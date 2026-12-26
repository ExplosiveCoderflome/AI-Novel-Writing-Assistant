use ga_core::{check_action_stub, ProposedAction};

fn main() {
    let probe = check_action_stub(ProposedAction {
        kind: "read",
        target: "healthcheck",
    });
    println!("ga-daemon v0.1.0 (Stage 0 scaffold) — constitutional probe: {:?}", probe);
}
