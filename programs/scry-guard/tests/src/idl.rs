//! The server builds its transactions from `idl/scry_guard.json`; this fails when the committed copy
//! is not the one `anchor build` just produced.
const BUILT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../target/idl/scry_guard.json");
const COMMITTED: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../idl/scry_guard.json");

/// ponytail: no JSON crate in deps.allow, so compare with all whitespace removed (same generator, same key
/// order); a crate such as serde_json would make this a parsed compare.
fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

#[test]
fn committed_idl_matches_the_fresh_build() {
    let built = std::fs::read_to_string(BUILT).expect("run `anchor build` first");
    let committed = std::fs::read_to_string(COMMITTED).expect("idl/scry_guard.json must be committed");
    assert!(
        squash(&built) == squash(&committed),
        "idl/scry_guard.json is stale: cp target/idl/scry_guard.json idl/scry_guard.json"
    );
}
