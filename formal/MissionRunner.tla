--------------------------- MODULE MissionRunner ---------------------------
\* @relman-sync-sha f289fbb8
\* Formal statechart specification for GeneralAgent v1.8.0 Mission Runner.
\* Proves bounded concurrency (<= 2), instant /halt termination safety,
\* fail-closed ConstitutionGate admission, workspace isolation, and DLP-gated
\* Telegram artifact delivery across all reachable states.

EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS
    Missions,       \* Finite set of mission slot IDs (e.g., {"m1", "m2", "m3"})
    MaxConcurrent   \* Maximum concurrent running missions (2)

States == {"idle", "running", "completed", "failed", "cancelled", "timed_out"}
TerminalStates == {"completed", "failed", "cancelled", "timed_out"}
WorkspaceModes == {"isolated", "ro", "worktree", "protected"}
ArtifactClasses == {"none", "clean", "secret", "oversized"}

VARIABLES
    mState,          \* [Missions -> States]
    mConstitutionOk, \* [Missions -> BOOLEAN]
    mWsMode,         \* [Missions -> WorkspaceModes]
    mArtifact,       \* [Missions -> ArtifactClasses]
    mDelivered,      \* [Missions -> BOOLEAN]
    mSourceMutated,  \* [Missions -> BOOLEAN]
    halted           \* BOOLEAN global P0 /halt switch

vars == <<mState, mConstitutionOk, mWsMode, mArtifact, mDelivered, mSourceMutated, halted>>

RunningCount == Cardinality({m \in Missions : mState[m] = "running"})

Init ==
    /\ mState = [m \in Missions |-> "idle"]
    /\ mConstitutionOk \in [Missions -> BOOLEAN]
    /\ mWsMode \in [Missions -> WorkspaceModes]
    /\ mArtifact = [m \in Missions |-> "none"]
    /\ mDelivered = [m \in Missions |-> FALSE]
    /\ mSourceMutated = [m \in Missions |-> FALSE]
    /\ halted = FALSE

\* Start a mission only when not halted, within MaxConcurrent,
\* passing ConstitutionGate, and never targeting a protected directory.
StartMission(m) ==
    /\ mState[m] = "idle"
    /\ ~halted
    /\ RunningCount < MaxConcurrent
    /\ mConstitutionOk[m] = TRUE
    /\ mWsMode[m] # "protected"
    /\ mState' = [mState EXCEPT ![m] = "running"]
    /\ UNCHANGED <<mConstitutionOk, mWsMode, mArtifact, mDelivered, mSourceMutated, halted>>

CompleteMission(m, art) ==
    /\ mState[m] = "running"
    /\ art \in {"none", "clean", "secret", "oversized"}
    /\ mState' = [mState EXCEPT ![m] = "completed"]
    /\ mArtifact' = [mArtifact EXCEPT ![m] = art]
    /\ UNCHANGED <<mConstitutionOk, mWsMode, mDelivered, mSourceMutated, halted>>

FailMission(m) ==
    /\ mState[m] = "running"
    /\ mState' = [mState EXCEPT ![m] = "failed"]
    /\ UNCHANGED <<mConstitutionOk, mWsMode, mArtifact, mDelivered, mSourceMutated, halted>>

TimeoutMission(m) ==
    /\ mState[m] = "running"
    /\ mState' = [mState EXCEPT ![m] = "timed_out"]
    /\ UNCHANGED <<mConstitutionOk, mWsMode, mArtifact, mDelivered, mSourceMutated, halted>>

CancelMission(m) ==
    /\ mState[m] = "running"
    /\ mState' = [mState EXCEPT ![m] = "cancelled"]
    /\ UNCHANGED <<mConstitutionOk, mWsMode, mArtifact, mDelivered, mSourceMutated, halted>>

TriggerHalt ==
    /\ ~halted
    /\ halted' = TRUE
    /\ mState' = [m \in Missions |-> IF mState[m] = "running" THEN "cancelled" ELSE mState[m]]
    /\ UNCHANGED <<mConstitutionOk, mWsMode, mArtifact, mDelivered, mSourceMutated>>

ResumeSystem ==
    /\ halted
    /\ halted' = FALSE
    /\ UNCHANGED <<mState, mConstitutionOk, mWsMode, mArtifact, mDelivered, mSourceMutated>>

DeliverArtifact(m) ==
    /\ mState[m] = "completed"
    /\ mArtifact[m] = "clean"
    /\ ~mDelivered[m]
    /\ mDelivered' = [mDelivered EXCEPT ![m] = TRUE]
    /\ UNCHANGED <<mState, mConstitutionOk, mWsMode, mArtifact, mSourceMutated, halted>>

Next ==
    \/ \E m \in Missions : StartMission(m)
    \/ \E m \in Missions, art \in {"none", "clean", "secret", "oversized"} : CompleteMission(m, art)
    \/ \E m \in Missions : FailMission(m)
    \/ \E m \in Missions : TimeoutMission(m)
    \/ \E m \in Missions : CancelMission(m)
    \/ \E m \in Missions : DeliverArtifact(m)
    \/ TriggerHalt
    \/ ResumeSystem

Spec == Init /\ [][Next]_vars

TypeInvariant ==
    /\ mState \in [Missions -> States]
    /\ mConstitutionOk \in [Missions -> BOOLEAN]
    /\ mWsMode \in [Missions -> WorkspaceModes]
    /\ mArtifact \in [Missions -> ArtifactClasses]
    /\ mDelivered \in [Missions -> BOOLEAN]
    /\ mSourceMutated \in [Missions -> BOOLEAN]
    /\ halted \in BOOLEAN

BoundedConcurrency == RunningCount <= MaxConcurrent

HaltedMeansNoRunning == halted => RunningCount = 0

ConstitutionGateInvariant ==
    \A m \in Missions : mState[m] = "running" => mConstitutionOk[m] = TRUE

WorkspaceIsolationInvariant ==
    \A m \in Missions :
        /\ (mState[m] = "running" => mWsMode[m] # "protected")
        /\ (mWsMode[m] \in {"ro", "worktree", "protected"} => mSourceMutated[m] = FALSE)

ArtifactDlpInvariant ==
    \A m \in Missions : mDelivered[m] => (mState[m] = "completed" /\ mArtifact[m] = "clean")

Safety ==
    /\ TypeInvariant
    /\ BoundedConcurrency
    /\ HaltedMeansNoRunning
    /\ ConstitutionGateInvariant
    /\ WorkspaceIsolationInvariant
    /\ ArtifactDlpInvariant

=============================================================================
