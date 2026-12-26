use ga_core::{check_action_stub, ProposedAction};

fn main() {
    let probe = check_action_stub(ProposedAction {
        kind: "run_eval",
        target: "stage0",
    });
    println!("ga-cli v0.1.0 (Stage 0 scaffold) — probe: {:?}", probe);
}
