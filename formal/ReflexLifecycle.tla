---- MODULE ReflexLifecycle ----
EXTENDS Naturals

CONSTANTS MaxHealPerDay

VARIABLES
  status,             \* "draft" | "shadow" | "active" | "quarantined"
  gates_passed,       \* BOOLEAN: Gates A..E all green
  golden_ok,          \* BOOLEAN: 100% regression suite green (Soft-HURT = 0)
  invariant_ok,       \* BOOLEAN: invariants.py passed on last execution
  invariant_intact,   \* BOOLEAN: SHA-256 of invariants.py unchanged during heal
  heal_count,         \* 0..MaxHealPerDay
  served_output       \* BOOLEAN: true only when reflex output returned directly

vars == <<status, gates_passed, golden_ok, invariant_ok, invariant_intact, heal_count, served_output>>

Init ==
  /\ status = "draft"
  /\ gates_passed = FALSE
  /\ golden_ok = FALSE
  /\ invariant_ok = TRUE
  /\ invariant_intact = TRUE
  /\ heal_count = 0
  /\ served_output = FALSE

VerifyPass ==
  /\ status = "draft"
  /\ gates_passed' = TRUE
  /\ golden_ok' = TRUE
  /\ status' = "shadow"
  /\ invariant_ok' = TRUE
  /\ invariant_intact' = TRUE
  /\ served_output' = FALSE
  /\ UNCHANGED <<heal_count>>

PromoteActive ==
  /\ status = "shadow"
  /\ gates_passed = TRUE
  /\ golden_ok = TRUE
  /\ invariant_intact = TRUE
  /\ status' = "active"
  /\ served_output' = FALSE
  /\ UNCHANGED <<gates_passed, golden_ok, invariant_ok, invariant_intact, heal_count>>

ServeCleanHit ==
  /\ status = "active"
  /\ gates_passed = TRUE
  /\ golden_ok = TRUE
  /\ invariant_intact = TRUE
  /\ invariant_ok' = TRUE
  /\ served_output' = TRUE
  /\ UNCHANGED <<status, gates_passed, golden_ok, invariant_intact, heal_count>>

SilentDriftFallback ==
  /\ status = "active"
  /\ invariant_ok' = FALSE
  /\ served_output' = FALSE
  /\ UNCHANGED <<status, gates_passed, golden_ok, invariant_intact, heal_count>>

HealSuccess ==
  /\ status \in {"active", "shadow"}
  /\ heal_count < MaxHealPerDay
  /\ invariant_intact = TRUE
  /\ heal_count' = heal_count + 1
  /\ gates_passed' = TRUE
  /\ golden_ok' = TRUE
  /\ invariant_ok' = TRUE
  /\ served_output' = FALSE
  /\ UNCHANGED <<status, invariant_intact>>

QuarantineOnFailure ==
  /\ status \in {"active", "shadow"}
  /\ (invariant_ok = FALSE \/ heal_count >= MaxHealPerDay)
  /\ status' = "quarantined"
  /\ served_output' = FALSE
  /\ UNCHANGED <<gates_passed, golden_ok, invariant_ok, invariant_intact, heal_count>>

Next ==
  \/ VerifyPass
  \/ PromoteActive
  \/ ServeCleanHit
  \/ SilentDriftFallback
  \/ HealSuccess
  \/ QuarantineOnFailure

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ status \in {"draft", "shadow", "active", "quarantined"}
  /\ gates_passed \in BOOLEAN
  /\ golden_ok \in BOOLEAN
  /\ invariant_ok \in BOOLEAN
  /\ invariant_intact \in BOOLEAN
  /\ heal_count \in 0..MaxHealPerDay
  /\ served_output \in BOOLEAN

NoUnverifiedActive ==
  (status = "active") => (gates_passed /\ golden_ok)

ZeroRegressionPromotion ==
  served_output => (status = "active" /\ golden_ok /\ gates_passed)

SilentDriftNeverServed ==
  (~invariant_ok) => (~served_output)

BoundedHealQuota ==
  heal_count <= MaxHealPerDay

InvariantReadOnlyDuringHeal ==
  served_output => invariant_intact

====
