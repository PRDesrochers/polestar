//! Currency and current PvP-rank guide syntax and pack-format negotiation.

use crate::common;
use common::*;
use forge_guide::format::{format_for, needs};
use forge_guide::js::{parse_json, V};
use forge_guide::when::parse_when;
use serde_json::{json, Value};

fn when(rest: &str) -> Value {
	plain(&parse_when(rest).unwrap_or_else(|e| panic!("{rest}: {}", e.error)))
}

fn guides(j: Value) -> Vec<V> {
	vec![parse_json(&j.to_string()).unwrap()]
}

#[test]
fn currency_and_pvp_rank_conditions_are_numeric_and_non_negatable() {
	assert_eq!(when("currency 1792 >= 7000"), json!({ "k": "currency", "currency": 1792, "op": ">=", "n": 7000 }));
	assert_eq!(when("pvprank<4"), json!({ "k": "pvprank", "op": "<", "n": 4 }));
	for bad in ["currency 0 >= 1", "currency 1792 >= nope", "!currency 1792 >= 1", "pvprank 15", "pvprank>=15", "!pvprank>=2"] {
		assert!(parse_when(bad).is_err(), "{bad}");
	}
}

#[test]
fn currency_and_pvp_rank_goals_compile_with_item_finality_and_format_14() {
	let r = compile(&guide_text(&[
		"step Afford the item",
		"  label start",
		"  currency 1792 7000 \"Honor Points\" for item 123",
		"  pvprank 4",
		"  when party 3",
		"  when currency 1792 >= 7000",
		"  when pvprank>=4",
		"  skipto end when pvprank>=5",
		"  task \"Continue\"",
		"step End",
		"  label end",
		"  loop start reset",
		"  task \"Done\"",
	]));
	assert!(r.errors.is_empty(), "{}", r.text);
	assert_eq!(
		r.steps()[0]["goals"],
		json!([
			{ "t": "currency", "currency": 1792, "amount": 7000, "currencyName": "Honor Points", "forItem": 123 },
			{ "t": "pvprank", "pvpRank": 4 },
			{ "t": "task", "text": "Continue" },
		])
	);
	assert_eq!(
		r.steps()[0]["when"],
		json!([
			{ "k": "party", "n": 3 },
			{ "k": "currency", "currency": 1792, "op": ">=", "n": 7000 },
			{ "k": "pvprank", "op": ">=", "n": 4 },
		])
	);
	assert_eq!(r.steps()[1]["loop"], json!({ "to": "start", "mode": "reset" }));
	assert_eq!(format_for(&r.guides), 14);
	assert_eq!(needs(14), Some("0.5.2"));
	let model = forge_guide::model::Guide::from_compiled(&r.guides[0]);
	assert_eq!(model.steps[0].goals[0].to_line(), r#"currency 1792 7000 "Honor Points" for item 123"#);
	assert_eq!(model.steps[0].goals[1].to_line(), "pvprank 4");
	let out = emit(&r.guides);
	assert!(out.contains("{ t = \"currency\", currency = 1792, amount = 7000, currencyName = \"Honor Points\", forItem = 123 },\n"), "{out}");
	assert!(out.contains("{ t = \"pvprank\", pvpRank = 4 },\n"), "{out}");
}

#[test]
fn malformed_currency_and_rank_goals_are_errors() {
	for line in ["currency 0 1 \"Honor\"", "currency 1792 0 \"Honor\"", "currency 1792 1 Honor", "currency 1792 1 \"Honor\" for item 0", "currency 1792 1 \"Honor\" for item 4294967296", "pvprank 15"]
	{
		assert!(!compile(&guide_text(&["step One", &format!("  {line}")])).errors.is_empty(), "{line}");
	}
}

#[test]
fn format_14_is_required_for_goals_and_predicates_anywhere() {
	assert_eq!(format_for(&guides(json!({ "steps": [{ "goals": [{ "t": "pvprank", "pvpRank": 4 }] }] }))), 14);
	assert_eq!(format_for(&guides(json!({ "steps": [{ "goals": [{ "t": "currency", "currency": 1792, "amount": 1 }] }] }))), 14);
	assert_eq!(format_for(&guides(json!({ "steps": [{ "goals": [{ "t": "task" }], "when": [{ "k": "pvprank", "op": ">=", "n": 1 }] }] }))), 14);
	assert_eq!(format_for(&guides(json!({ "steps": [{ "goals": [{ "t": "task" }], "skipto": [{ "to": "end", "when": { "k": "currency", "currency": 1792, "op": ">=", "n": 1 } }] }] }))), 14);
	assert_eq!(format_for(&guides(json!({ "nextWhen": { "t/end": [{ "k": "pvprank", "op": ">", "n": 0 }] } }))), 14);
	assert_eq!(format_for(&guides(json!({ "steps": [{ "goals": [{ "t": "task" }] }] }))), 5);
}
