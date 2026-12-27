//! Pure deterministic kernel state machine (zero I/O, zero wall clock).
//!
//! Enforces:
//! - P0 immediate Halt supremacy (blocks all scheduling until explicit owner resume).
//! - P1 owner-interactive reserve slots so P2/P3 background RSI cannot starve the owner.
//! - Stop-Early Guard 4-step gate (`L1Repro -> L2Fix -> L3LintTypes -> L4IndependentVerifier`).
//! - Dual fault triage (`InfraFault` backoff vs `CognitiveFault` 3-strike refute).
//! - Stall breaker after 3 consecutive zero-progress ticks.

use serde::{Deserialize, Serialize};

/// Task priority classes ordered from highest to lowest urgency.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Priority {
    P0Halt = 0,
    P1Owner = 1,
    P2Mission = 2,
    P3BackgroundRsi = 3,
}

/// Ordered Stop-Early Guard verification gates (Upgrade 5D).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum GateStage {
    None = 0,
    L1Repro = 1,
    L2Fix = 2,
    L3LintTypes = 3,
    L4IndependentVerifier = 4,
}

/// Fault classification separating transient infrastructure failures from cognitive loops.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum FaultKind {
    InfraFault,
    CognitiveFault,
}

/// High-level lifecycle status of the kernel state machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum KernelPhase {
    Running,
    Halted,
    AttemptHalted,
    StallBroken,
}

/// Pure immutable state snapshot of the kernel scheduler.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KernelState {
    pub phase: KernelPhase,
    pub total_slots: u8,
    pub p1_reserve_slots: u8,
    pub active_p1: u8,
    pub active_background: u8,
    pub current_gate: GateStage,
    pub cognitive_strikes: u8,
    pub infra_backoffs: u32,
    pub zero_progress_ticks: u8,
    pub promoted_count: u64,
    pub refuted_count: u64,
}

impl KernelState {
    /// Construct a healthy running state with 20–30% P1 reserve capacity.
    pub fn new(total_slots: u8, p1_reserve_slots: u8) -> Self {
        let clamped_total = total_slots.max(1);
        let clamped_reserve = p1_reserve_slots.min(clamped_total);
        Self {
            phase: KernelPhase::Running,
            total_slots: clamped_total,
            p1_reserve_slots: clamped_reserve,
            active_p1: 0,
            active_background: 0,
            current_gate: GateStage::None,
            cognitive_strikes: 0,
            infra_backoffs: 0,
            zero_progress_ticks: 0,
            promoted_count: 0,
            refuted_count: 0,
        }
    }

    pub fn background_cap(&self) -> u8 {
        self.total_slots.saturating_sub(self.p1_reserve_slots)
    }

    pub fn total_active(&self) -> u8 {
        self.active_p1.saturating_add(self.active_background)
    }
}

/// Pure inputs driving kernel state transitions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum KernelEvent {
    HaltRequested { reason: String },
    ResumeByOwner,
    StartAttempt,
    ScheduleTask { id: String, priority: Priority },
    CompleteTask { priority: Priority },
    CompleteGate { stage: GateStage },
    MarkReadyToPromote,
    RecordFault { kind: FaultKind, reason: String },
    ProgressTick { made_progress: bool },
    ResetBreakerByOwner,
}

/// Side-effect commands emitted by [`transition`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum KernelEffect {
    TerminateChildren,
    FlushLedger,
    AdmitTask { id: String, priority: Priority },
    DeferTask { id: String, priority: Priority, reason: String },
    ScheduleInfraBackoff { attempt: u32, reason: String },
    ArchiveRefutedHypothesis { reason: String },
    RejectStopEarly { current_gate: GateStage },
    PromoteCandidate,
    TripStallBreaker { ticks: u8 },
    Noop,
}

/// Pure deterministic transition function `(State, Event) -> (NewState, Effects[])`.
pub fn transition(state: &KernelState, event: KernelEvent) -> (KernelState, Vec<KernelEffect>) {
    let mut next = state.clone();
    let mut effects = Vec::new();

    // P0 Halt supremacy: overrides every phase immediately.
    if let KernelEvent::HaltRequested { .. } = event {
        next.phase = KernelPhase::Halted;
        next.active_p1 = 0;
        next.active_background = 0;
        effects.push(KernelEffect::TerminateChildren);
        effects.push(KernelEffect::FlushLedger);
        return (next, effects);
    }

    match event {
        KernelEvent::HaltRequested { .. } => unreachable!(),
        KernelEvent::ResumeByOwner => {
            if next.phase == KernelPhase::Halted {
                next.phase = KernelPhase::Running;
                next.zero_progress_ticks = 0;
            }
            effects.push(KernelEffect::FlushLedger);
        }
        KernelEvent::ResetBreakerByOwner => {
            if matches!(
                next.phase,
                KernelPhase::AttemptHalted | KernelPhase::StallBroken
            ) {
                next.phase = KernelPhase::Running;
                next.cognitive_strikes = 0;
                next.zero_progress_ticks = 0;
                next.current_gate = GateStage::None;
            }
            effects.push(KernelEffect::FlushLedger);
        }
        KernelEvent::StartAttempt => {
            if next.phase != KernelPhase::Running {
                effects.push(KernelEffect::Noop);
            } else {
                next.current_gate = GateStage::None;
                next.cognitive_strikes = 0;
                next.zero_progress_ticks = 0;
            }
        }
        KernelEvent::ScheduleTask { id, priority } => {
            if next.phase != KernelPhase::Running {
                effects.push(KernelEffect::DeferTask {
                    id,
                    priority,
                    reason: format!("kernel phase is {:?}", next.phase),
                });
                return (next, effects);
            }
            match priority {
                Priority::P0Halt => {
                    next.phase = KernelPhase::Halted;
                    next.active_p1 = 0;
                    next.active_background = 0;
                    effects.push(KernelEffect::TerminateChildren);
                    effects.push(KernelEffect::FlushLedger);
                }
                Priority::P1Owner => {
                    if next.total_active() < next.total_slots {
                        next.active_p1 += 1;
                        effects.push(KernelEffect::AdmitTask { id, priority });
                    } else {
                        effects.push(KernelEffect::DeferTask {
                            id,
                            priority,
                            reason: "all slots occupied".into(),
                        });
                    }
                }
                Priority::P2Mission | Priority::P3BackgroundRsi => {
                    if next.active_background < next.background_cap()
                        && next.total_active() < next.total_slots
                    {
                        next.active_background += 1;
                        effects.push(KernelEffect::AdmitTask { id, priority });
                    } else {
                        effects.push(KernelEffect::DeferTask {
                            id,
                            priority,
                            reason: "background cap reached; P1 reserve protected".into(),
                        });
                    }
                }
            }
        }
        KernelEvent::CompleteTask { priority } => match priority {
            Priority::P0Halt => {}
            Priority::P1Owner => next.active_p1 = next.active_p1.saturating_sub(1),
            Priority::P2Mission | Priority::P3BackgroundRsi => {
                next.active_background = next.active_background.saturating_sub(1);
            }
        },
        KernelEvent::CompleteGate { stage } => {
            if next.phase != KernelPhase::Running {
                effects.push(KernelEffect::RejectStopEarly {
                    current_gate: next.current_gate,
                });
                return (next, effects);
            }
            let expected = next_required_gate(next.current_gate);
            if Some(stage) == expected {
                next.current_gate = stage;
                next.zero_progress_ticks = 0;
            } else {
                effects.push(KernelEffect::RejectStopEarly {
                    current_gate: next.current_gate,
                });
            }
        }
        KernelEvent::MarkReadyToPromote => {
            if next.phase == KernelPhase::Running
                && next.current_gate == GateStage::L4IndependentVerifier
            {
                next.promoted_count = next.promoted_count.saturating_add(1);
                next.current_gate = GateStage::None;
                next.cognitive_strikes = 0;
                next.zero_progress_ticks = 0;
                effects.push(KernelEffect::PromoteCandidate);
                effects.push(KernelEffect::FlushLedger);
            } else {
                effects.push(KernelEffect::RejectStopEarly {
                    current_gate: next.current_gate,
                });
            }
        }
        KernelEvent::RecordFault { kind, reason } => match kind {
            FaultKind::InfraFault => {
                // Transient infra faults back off without consuming cognitive strikes.
                next.infra_backoffs = next.infra_backoffs.saturating_add(1);
                effects.push(KernelEffect::ScheduleInfraBackoff {
                    attempt: next.infra_backoffs,
                    reason,
                });
            }
            FaultKind::CognitiveFault => {
                next.cognitive_strikes = next.cognitive_strikes.saturating_add(1);
                if next.cognitive_strikes >= 3 {
                    next.phase = KernelPhase::AttemptHalted;
                    next.refuted_count = next.refuted_count.saturating_add(1);
                    next.current_gate = GateStage::None;
                    effects.push(KernelEffect::ArchiveRefutedHypothesis { reason });
                    effects.push(KernelEffect::FlushLedger);
                }
            }
        },
        KernelEvent::ProgressTick { made_progress } => {
            if next.phase != KernelPhase::Running {
                effects.push(KernelEffect::Noop);
                return (next, effects);
            }
            if made_progress {
                next.zero_progress_ticks = 0;
            } else {
                next.zero_progress_ticks = next.zero_progress_ticks.saturating_add(1);
                if next.zero_progress_ticks >= 3 {
                    next.phase = KernelPhase::StallBroken;
                    effects.push(KernelEffect::TripStallBreaker {
                        ticks: next.zero_progress_ticks,
                    });
                    effects.push(KernelEffect::FlushLedger);
                }
            }
        }
    }

    (next, effects)
}

fn next_required_gate(current: GateStage) -> Option<GateStage> {
    match current {
        GateStage::None => Some(GateStage::L1Repro),
        GateStage::L1Repro => Some(GateStage::L2Fix),
        GateStage::L2Fix => Some(GateStage::L3LintTypes),
        GateStage::L3LintTypes => Some(GateStage::L4IndependentVerifier),
        GateStage::L4IndependentVerifier => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn arb_priority() -> impl Strategy<Value = Priority> {
        prop_oneof![
            Just(Priority::P0Halt),
            Just(Priority::P1Owner),
            Just(Priority::P2Mission),
            Just(Priority::P3BackgroundRsi),
        ]
    }

    fn arb_gate() -> impl Strategy<Value = GateStage> {
        prop_oneof![
            Just(GateStage::L1Repro),
            Just(GateStage::L2Fix),
            Just(GateStage::L3LintTypes),
            Just(GateStage::L4IndependentVerifier),
        ]
    }

    fn arb_event() -> impl Strategy<Value = KernelEvent> {
        prop_oneof![
            Just(KernelEvent::HaltRequested {
                reason: "owner".into()
            }),
            Just(KernelEvent::ResumeByOwner),
            Just(KernelEvent::StartAttempt),
            arb_priority().prop_map(|p| KernelEvent::ScheduleTask {
                id: "t".into(),
                priority: p
            }),
            arb_priority().prop_map(|p| KernelEvent::CompleteTask { priority: p }),
            arb_gate().prop_map(|s| KernelEvent::CompleteGate { stage: s }),
            Just(KernelEvent::MarkReadyToPromote),
            prop_oneof![Just(FaultKind::InfraFault), Just(FaultKind::CognitiveFault)]
                .prop_map(|k| KernelEvent::RecordFault {
                    kind: k,
                    reason: "sim".into()
                }),
            any::<bool>().prop_map(|p| KernelEvent::ProgressTick { made_progress: p }),
            Just(KernelEvent::ResetBreakerByOwner),
        ]
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]

        #[test]
        fn kernel_invariants_hold_under_random_fault_sequences(
            events in prop::collection::vec(arb_event(), 1..80)
        ) {
            let mut state = KernelState::new(10, 3);
            for ev in events {
                let prev_phase = state.phase;
                let prev_gate = state.current_gate;
                let prev_strikes = state.cognitive_strikes;
                let prev_promoted = state.promoted_count;
                let prev_ticks = state.zero_progress_ticks;

                let (next, effects) = transition(&state, ev.clone());

                // Invariant 1: P0 halt supremacy.
                if matches!(ev, KernelEvent::HaltRequested { .. }) {
                    prop_assert_eq!(next.phase, KernelPhase::Halted);
                    prop_assert_eq!(next.active_p1, 0);
                    prop_assert_eq!(next.active_background, 0);
                    prop_assert!(effects.contains(&KernelEffect::TerminateChildren));
                }

                // Invariant 2: P1 reserve slots are never consumed by background work.
                prop_assert!(next.active_background <= next.background_cap());
                prop_assert!(next.total_active() <= next.total_slots);

                // Invariant 3: Halted phase never admits tasks.
                if prev_phase == KernelPhase::Halted {
                    let admitted = effects.iter().any(|e| matches!(e, KernelEffect::AdmitTask { .. }));
                    prop_assert!(!admitted, "halted phase must never admit tasks");
                }

                // Invariant 4: Promotion requires Running + L4IndependentVerifier.
                if next.promoted_count > prev_promoted {
                    prop_assert_eq!(prev_phase, KernelPhase::Running);
                    prop_assert_eq!(prev_gate, GateStage::L4IndependentVerifier);
                }

                // Invariant 5: Infra faults never increment cognitive strikes.
                if matches!(ev, KernelEvent::RecordFault { kind: FaultKind::InfraFault, .. }) {
                    prop_assert_eq!(next.cognitive_strikes, prev_strikes);
                }

                // Invariant 6: 3rd zero-progress tick while running trips stall breaker.
                if prev_phase == KernelPhase::Running
                    && matches!(ev, KernelEvent::ProgressTick { made_progress: false })
                    && prev_ticks == 2
                {
                    prop_assert_eq!(next.phase, KernelPhase::StallBroken);
                    let tripped = effects.iter().any(|e| matches!(e, KernelEffect::TripStallBreaker { .. }));
                    prop_assert!(tripped, "3rd zero-progress tick must trip stall breaker");
                }

                state = next;
            }
        }
    }

    #[test]
    fn stop_early_guard_and_dual_fault_triage() {
        let mut s = KernelState::new(4, 1);
        let (s1, ef1) = transition(&s, KernelEvent::MarkReadyToPromote);
        assert!(ef1.contains(&KernelEffect::RejectStopEarly {
            current_gate: GateStage::None
        }));
        s = s1;

        for gate in [
            GateStage::L1Repro,
            GateStage::L2Fix,
            GateStage::L3LintTypes,
            GateStage::L4IndependentVerifier,
        ] {
            let (ns, ef) = transition(&s, KernelEvent::CompleteGate { stage: gate });
            assert!(ef.is_empty());
            s = ns;
        }
        let (ns, ef) = transition(&s, KernelEvent::MarkReadyToPromote);
        assert_eq!(ns.promoted_count, 1);
        assert!(ef.contains(&KernelEffect::PromoteCandidate));

        // 2 infra faults leave cognitive strikes at 0.
        let (s2, _) = transition(
            &ns,
            KernelEvent::RecordFault {
                kind: FaultKind::InfraFault,
                reason: "smb".into(),
            },
        );
        assert_eq!(s2.cognitive_strikes, 0);
        assert_eq!(s2.infra_backoffs, 1);

        // 3 cognitive faults halt attempt & archive refuted hypothesis.
        let mut sc = s2;
        let mut last_ef = Vec::new();
        for _ in 0..3 {
            let (n, e) = transition(
                &sc,
                KernelEvent::RecordFault {
                    kind: FaultKind::CognitiveFault,
                    reason: "loop".into(),
                },
            );
            sc = n;
            last_ef = e;
        }
        assert_eq!(sc.phase, KernelPhase::AttemptHalted);
        assert_eq!(sc.refuted_count, 1);
        assert!(last_ef
            .iter()
            .any(|e| matches!(e, KernelEffect::ArchiveRefutedHypothesis { .. })));
    }
}
