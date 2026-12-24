//! Player-reported step advice applied by the real writer fix pass, before generated guides are rebuilt.

use forge_writer::fixes::{apply, FixRow, Records};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

const FILE: &str = "forever/horde/07-ashenvale.guide";
const ESCORT: &str =
	"Lakota Windsong is held captive beside Arnak Grimtotem (29): clear the guards and Arnak first, then free her and protect her on the walk down; Grimtotem ambushers come at you on the way.";
const ARNAK: &str = "  collect 12884 quest 5147 @38.1,26.9 -- Arnak Grimtotem\n";
const LAKOTA: &str = "  accept 4904 @37.95,26.45 -- Lakota Windsong\n  complete 4904\n";

fn document(file: &str) -> Value {
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	serde_json::from_slice(&std::fs::read(root.join(file)).unwrap()).unwrap()
}

fn warning_records() -> Value {
	let all = document("data/guide-fixes.json");
	json!({ "fixes": all["fixes"].as_array().unwrap().iter().filter(|r| r["issue"] == 2282).collect::<Vec<_>>() })
}

fn written(text: &str, faction: &str, quests: &[u32]) -> (String, Vec<FixRow>) {
	let mut tree = BTreeMap::from([(FILE.to_string(), text.to_string())]);
	let records = warning_records();
	let rows = apply(&mut tree, &[FILE.into()], &quests.iter().copied().collect::<HashSet<_>>(), Some(faction), Records { places: None, guide_fixes: Some(&records) }, None);
	(tree.remove(FILE).unwrap(), rows)
}

fn without_tips(text: &str) -> Vec<&str> {
	text.lines().filter(|l| !l.trim_start().starts_with("tip ")).collect()
}

fn assert_warning(tip: &str) {
	assert!(tip.starts_with("Great Lift"), "name the detour first, before the default one-line tip is cut short: {tip}");
	assert!(tip.contains("arrow") && tip.contains("canyon floor"), "warn about navigation and qualify the approach by the player's floor: {tip}");
	assert!(tip.contains("rope bridges"), "the existing climb crosses the bridges: {tip}");
	assert!(tip.ends_with(ESCORT), "a replacement tip must retain the combat order and escort/ambusher advice: {tip}");
}

#[test]
fn riverglades_old_rot_chum_hand_in_waits_for_the_harpoon() {
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let all = document("data/guide-fixes.json");
	let records = json!({ "fixes": all["fixes"].as_array().unwrap().iter().filter(|r| {
		r["at"]["quest"] == 95120 && r["at"]["goal"] == "turnin"
	}).collect::<Vec<_>>() });
	for (side, faction) in [("alliance", "Alliance"), ("horde", "Horde")] {
		let file = format!("forever/{side}/40-50/01b-riverglades.guide");
		let seed = std::fs::read_to_string(root.join("forge/seed/guides").join(&file)).unwrap();
		// The seed carries the gate since the hand edit; the writer's input before the record is the step without it.
		let before = seed.replace("\r\n", "\n").replacen("  when complete 95120\n", "", 1);
		let mut tree = BTreeMap::from([(file.clone(), before.clone())]);
		let write = |tree: &mut BTreeMap<String, String>| {
			apply(tree, std::slice::from_ref(&file), &HashSet::from([95120]), Some(faction), Records { places: None, guide_fixes: Some(&records) }, None);
		};
		write(&mut tree);
		let after = &tree[&file];
		let hand_in = after.split("\nstep ").find(|step| step.lines().any(|line| line.trim() == "turnin 95120")).unwrap();
		assert!(hand_in.lines().any(|line| line.trim() == "when complete 95120"), "{faction}: {hand_in}");
		assert_eq!(after.replacen("  when complete 95120\n", "", 1), before, "{faction}: only the hand-in gate should change");
		assert_eq!(after, &seed.replace("\r\n", "\n"), "{faction}: the record writes what the seed carries");
		let after = after.clone();
		write(&mut tree);
		assert_eq!(tree[&file], after, "{faction}: the gate should not be duplicated");
	}
}

#[test]
fn alliance_bloodsail_hand_in_shares_the_return_after_zanzil_4934() {
	let all = document("data/guide-fixes.json");
	let records = json!({ "fixes": all["fixes"].as_array().unwrap().iter().filter(|r| r["issue"] == 4934).collect::<Vec<_>>() });
	let file = "forever/alliance/40-50/05-the-hinterlands.guide";
	// Exercise the original route as well as the seed that already carries the fix.
	let seed = r"guide forever/alliance/40-50/05-the-hinterlands

step Booty Bay
  turnin 604
  accept 608

step The Bloodsail captains
  kill 2546 quest 608.3

step Booty Bay
  turnin 608

step Naga Explorers
  tip Leave town by the tunnel.
  collect 4029 quest 617

step Zanzil's village
  collect 3925 quest 609

step Booty Bay
  turnin 617
  turnin 621
  turnin 609
";
	let mut tree = BTreeMap::from([(file.to_string(), seed.to_string())]);
	let write =
		|tree: &mut BTreeMap<String, String>| apply(tree, &[file.into()], &HashSet::from([604, 608, 609, 617, 621]), Some("Alliance"), Records { places: None, guide_fixes: Some(&records) }, None);
	let rows = write(&mut tree);
	let out = tree[file].clone();
	let steps: Vec<_> = out.split("\nstep ").collect();
	let at = |goal: &str| steps.iter().position(|s| s.contains(goal)).unwrap();
	let home = at("turnin 608");
	assert_eq!(out.matches("turnin 608").count(), 1);
	assert_eq!(home, at("turnin 609"));
	assert_eq!(home, at("turnin 617"));
	assert_eq!(home, at("turnin 621"));
	assert_eq!(at("turnin 604"), at("accept 608"));
	assert!(steps[at("accept 608")].contains("Skip this quest"));
	assert!(at("kill 2546 quest 608.3") < at("collect 4029 quest 617"));
	assert!(at("collect 3925 quest 609") < home);
	assert!(!steps[at("collect 4029 quest 617")].contains("Leave town"));
	assert!(rows.iter().all(|row| row.state == "applied"), "{rows:?}");
	write(&mut tree);
	assert_eq!(tree[file], out);
	let shipped = include_str!("../../../../forge/seed/guides/forever/alliance/40-50/05-the-hinterlands.guide");
	tree.insert(file.to_string(), shipped.to_string());
	write(&mut tree);
	assert_eq!(tree[file], shipped);
}

#[test]
fn scaring_shaky_loops_reach_the_northern_mistvale_spawns_5890() {
	let file = "forever/horde/40-50/01-stranglethorn-vale.guide";
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let before = std::fs::read_to_string(root.join("forge/seed/guides").join(file)).unwrap().replace("\r\n", "\n");
	let all = document("data/guide-fixes.json");
	let records = json!({ "fixes": all["fixes"].as_array().unwrap().iter().filter(|r| r["issue"] == 5890).collect::<Vec<_>>() });
	// Strip the two northern lines from seed first so the test verifies apply() inserts them on a fresh write and is idempotent on a second pass.
	let northern_points = ["  goto 32.01,59.82 map 1434 era r 22", "  goto 33.60,62.23 map 1434 era r 22"];
	let before = before.lines().filter(|l| !northern_points.contains(l)).collect::<Vec<_>>().join("\n") + "\n";
	let mut tree = BTreeMap::from([(file.to_string(), before.clone())]);
	let write = |tree: &mut BTreeMap<String, String>| apply(tree, &[file.into()], &HashSet::from([571, 606]), Some("Horde"), Records { places: None, guide_fixes: Some(&records) }, None);
	let fixes = write(&mut tree);
	assert!(fixes.iter().any(|r| r.state == "applied"), "{fixes:?}");
	let after = tree[file].clone();
	let step = after.split("\nstep ").find(|s| s.lines().next() == Some("Mistvale gorillas")).unwrap();
	assert!(step.lines().any(|l| l.trim() == "loop"), "{step}");
	for goal in ["collect 3862 quest 571 ", "collect 3919 quest 606.1 "] {
		assert!(step.lines().any(|l| l.trim_start().starts_with(goal)), "{step}");
	}
	for point in northern_points {
		assert_eq!(step.lines().filter(|l| *l == point).count(), 1, "{step}");
	}
	assert_eq!(after.lines().filter(|l| !northern_points.contains(l)).collect::<Vec<_>>(), before.lines().collect::<Vec<_>>());
	write(&mut tree);
	assert_eq!(tree[file], after);
}

#[test]
fn report_2282_warns_at_arnak_and_lakota_even_when_the_writer_separates_their_steps() {
	let old = format!("  tip Climb the path to the top of Darkcloud Pinnacle. {ESCORT}\n");
	for (body, quests, tips) in [
		(format!("step Lakota Windsong\n{old}{ARNAK}{LAKOTA}"), vec![5147, 4904], 1),
		(format!("step Arnak Grimtotem\n{old}{ARNAK}\nstep Lakota Windsong\n{LAKOTA}"), vec![5147, 4904], 2),
		(format!("step Arnak Grimtotem\n{old}{ARNAK}"), vec![5147], 1),
		(format!("step Lakota Windsong\n{old}{LAKOTA}"), vec![4904], 1),
	] {
		let before = format!("guide forever/horde/07-ashenvale\nzone Thousand Needles\n\n{body}\nstep Freewind Post\n  turnin 5147\n  turnin 4904\n");
		let (after, rows) = written(&before, "Horde", &quests);
		assert_eq!(without_tips(&after), without_tips(&before), "no new waypoint, changed objective, gate or quest order");
		let actual: Vec<_> = after.lines().filter_map(|l| l.strip_prefix("  tip ")).collect();
		assert_eq!(actual.len(), tips, "one complete tip at each approach, without duplication");
		for tip in actual {
			assert_warning(tip);
		}
		assert_eq!(rows.len(), 2, "both approaches need durable anchors");
		assert!(rows.iter().all(|r| matches!(r.state.as_str(), "applied" | "redundant" | "not for this start")), "{rows:?}");
		let (again, rows) = written(&after, "Horde", &quests);
		assert_eq!(again, after, "another writer pass must not duplicate or change the advice");
		assert!(rows.iter().all(|r| matches!(r.state.as_str(), "redundant" | "not for this start")), "{rows:?}");
	}
}

#[test]
fn report_2282_does_not_add_the_horde_detour_warning_to_other_routes() {
	let before = format!("guide forever/alliance/test\nzone Thousand Needles\n\nstep Lakota Windsong\n{ARNAK}{LAKOTA}");
	let (after, rows) = written(&before, "Alliance", &[5147, 4904]);
	assert_eq!(after, before);
	assert!(rows.iter().all(|r| r.state == "not for this start"));
}

#[test]
fn riverglades_bounties_share_the_first_board_visit_in_both_routes() {
	let records = document("data/guide-fixes.json");
	let records = json!({
		"fixes": records["fixes"].as_array().unwrap().iter()
			.filter(|r| r["pr"] == 3645)
			.collect::<Vec<_>>()
	});
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	for (side, faction) in [("alliance", "Alliance"), ("horde", "Horde")] {
		let file = format!("forever/{side}/40-50/01b-riverglades.guide");
		let before = std::fs::read_to_string(root.join("forge/seed/guides").join(&file)).unwrap().replace("\r\n", "\n");
		let mut tree = BTreeMap::from([(file.clone(), before.clone())]);
		let quests = HashSet::from([95118, 95119, 95120, 95254]);
		let write = |tree: &mut BTreeMap<String, String>| apply(tree, std::slice::from_ref(&file), &quests, Some(faction), Records { places: None, guide_fixes: Some(&records) }, None);
		let rows = write(&mut tree);
		assert_eq!(rows.iter().filter(|r| r.state == "applied" || r.state == "redundant").count(), 3, "{faction}: {rows:?}");
		let after = tree[&file].clone();
		let consecutive = |text: &str| {
			text.lines()
				.map(str::trim)
				.filter(|line| forge_guide::parse::VERBS.contains(&line.split_whitespace().next().unwrap_or("")))
				.skip_while(|line| !line.starts_with("accept 95254 "))
				.take(4)
				.map(|line| line.split_whitespace().nth(1).unwrap().parse::<u32>().unwrap())
				.collect::<Vec<_>>()
		};
		assert_eq!(consecutive(&after), [95254, 95120, 95118, 95119], "{faction}");
		let step_with = |goal: &str| after.split("\nstep ").find(|step| step.lines().any(|line| line.trim_start().starts_with(goal))).unwrap();
		let port = step_with("accept 95254 ");
		assert_eq!(port.lines().next(), Some("Powderfuse Port"), "{faction}");
		assert!(!port.contains("north pier"), "{faction}");
		let pier = step_with("accept 95118 ");
		assert_eq!(pier.lines().next(), Some("The north pier"), "{faction}");
		assert!(pier.contains("\n  tip Find Wharfmaster Whizzbuzz on the north pier."), "{faction}");
		assert!(pier.contains("\n  accept 95119 "), "{faction}");
		if faction == "Horde" {
			let delivery = step_with("turnin 97332 ");
			assert_eq!(delivery.lines().next(), Some("Wharfmaster Whizzbuzz"));
			assert!(delivery.contains("\n  when onquest 97332"));
		}
		let step = step_with("accept 95120 ");
		assert!(step.lines().any(|line| line.trim() == "when group 95120"), "{faction}");
		for line in before.lines().filter(|line| line.contains("95120") && !line.contains("accept 95120")) {
			assert!(after.lines().any(|actual| actual == line), "{faction}: {line}");
		}
		let rows = write(&mut tree);
		assert_eq!(tree[&file], after, "{faction}: {rows:?}");
	}
}

/// Northshire Abbey after Echo Ridge Mine: Marshal McBride's two follow-ups are taken right after his
/// hand-in, and Brother Paxton's optional hand-in of the Nibbled-On Book comes after them (McBride once,
/// not McBride, Paxton, McBride). The book's two earlier hand-ins at the Abbey stay where they are.
#[test]
fn northshire_abbey_takes_mcbrides_follow_ups_before_brother_paxton() {
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let all = document("data/guide-fixes.json");
	let records = json!({ "fixes": all["fixes"].as_array().unwrap().iter().filter(|r| {
		r["at"]["goal"] == "accept" && (r["at"]["quest"] == 54 || r["at"]["quest"] == 96627)
	}).collect::<Vec<_>>() });
	let file = "forever/alliance/human/01-elwynn-forest.guide".to_string();
	let before = std::fs::read_to_string(root.join("guides").join(&file)).unwrap().replace("\r\n", "\n");
	let mut tree = BTreeMap::from([(file.clone(), before.clone())]);
	apply(&mut tree, std::slice::from_ref(&file), &HashSet::from([21, 54, 96627, 91741]), Some("Alliance"), Records { places: None, guide_fixes: Some(&records) }, None);
	let after = &tree[&file];
	let goal = |l: &str| l.split("--").next().unwrap().trim().to_string();
	let step = after.split("\nstep ").find(|s| s.lines().any(|l| goal(l) == "accept 54")).unwrap();
	let order: Vec<String> = step.lines().map(goal).filter(|l| ["turnin 21", "accept 54", "accept 96627", "turnin 91741 optional"].contains(&l.as_str())).collect();
	assert_eq!(order, ["turnin 21", "accept 54", "accept 96627", "turnin 91741 optional"], "McBride's hand-in, his two follow-ups, then Paxton");
	let hand_ins = |text: &str| text.lines().filter(|l| goal(l) == "turnin 91741 optional").count();
	assert_eq!(hand_ins(after), hand_ins(&before), "no hand-in of the book is added or lost");
	let first_two = |text: &str| text.lines().enumerate().filter(|(_, l)| goal(l) == "turnin 91741 optional").map(|(n, _)| n).take(2).collect::<Vec<_>>();
	assert_eq!(first_two(after), first_two(&before), "the two earlier Abbey hand-ins stay where they are");
	assert_eq!(after.lines().count(), before.lines().count(), "lines move, none is added or dropped");
}

// Lakeshire's first stop (#7289) went past Foreman Oslow at the bridge to Shawn, back to Oslow, and down to the docks before
// the inn. The records make it one loop from the bridge, with Shawn last, and the tip names the givers in that order.
#[test]
fn lakeshires_first_stop_is_one_loop_from_the_bridge_7289() {
	let file = "forever/alliance/03-loch-modan.guide";
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let fixes = document("data/guide-fixes.json");
	let fixes = json!({ "fixes": fixes["fixes"].as_array().unwrap().iter().filter(|r| r["issue"] == 7289).cloned().collect::<Vec<_>>() });
	assert_eq!(fixes["fixes"].as_array().unwrap().len(), 5);
	let ours = |s: &&str| s.lines().any(|l| l.split_whitespace().take(2).eq(["accept", "3741"]));
	let step_of = |text: &str| text.split("\nstep ").find(ours).unwrap().to_string();
	// The step as the route build wrote it, so the test still reads after the seed carries the records.
	let seed = std::fs::read_to_string(root.join("forge/seed/guides").join(file)).unwrap().replace("\r\n", "\n");
	let old = "Lakeshire\n  tip Cross the long bridge north into town: Shawn and Hilary play by the shore.\n  accept 3741                                 -- Shawn\n  accept 125                                  -- Foreman Oslow\n  accept 118                                  -- Verner Osgood\n  accept 120                                  -- Magistrate Solomon\n  accept 127                                  -- Dockmaster Baren\n  turnin 65                                   -- Wiley the Black\n  accept 132\n  accept 129                                  -- Darcy, inside\n  accept 92                                   -- Chef Breanna, inside\n";
	let before = seed.replacen(&step_of(&seed), old, 1);
	let mut tree = BTreeMap::from([(file.to_string(), before.clone())]);
	let quests = HashSet::from([3741, 125, 118, 120, 127, 65, 132, 129, 92]);
	let write = |tree: &mut BTreeMap<String, String>, side: &str| apply(tree, &[file.into()], &quests, Some(side), Records { places: None, guide_fixes: Some(&fixes) }, None);
	let rows = write(&mut tree, "Alliance");
	assert!(rows.len() == 5 && rows.iter().all(|r| r.state == "applied"), "{rows:?}");
	let after = tree[file].clone();
	let step = step_of(&after);
	let goals: Vec<String> =
		step.lines().filter(|l| ["accept", "turnin"].contains(&l.split_whitespace().next().unwrap_or(""))).map(|l| l.split_whitespace().take(2).collect::<Vec<_>>().join(" ")).collect();
	assert_eq!(goals, ["accept 125", "accept 118", "accept 120", "accept 129", "accept 92", "turnin 65", "accept 132", "accept 127", "accept 3741"], "{step}");
	let tip = step.lines().find(|l| l.trim_start().starts_with("tip ")).unwrap();
	let named: Vec<usize> = ["Oslow", "Verner", "Solomon", "Darcy", "Breanna", "Wiley", "Baren", "Shawn"].iter().map(|n| tip.find(n).unwrap()).collect();
	assert!(named.is_sorted(), "{tip}");
	// Nothing outside the step moves, a second write changes nothing, and the Horde does not take the records.
	let rest = |text: &str| text.split("\nstep ").filter(|s| !ours(s)).map(str::to_string).collect::<Vec<_>>();
	assert_eq!(rest(&before), rest(&after));
	write(&mut tree, "Alliance");
	assert_eq!(tree[file], after);
	let mut horde = BTreeMap::from([(file.to_string(), before.clone())]);
	write(&mut horde, "Horde");
	assert_eq!(horde[file], before);
}

#[test]
fn stone_circle_is_outside_livs_workshop_for_both_factions() {
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let all = document("data/guide-fixes.json");
	let records = json!({ "fixes": all["fixes"].as_array().unwrap().iter().filter(|r| r["issue"] == 5140).collect::<Vec<_>>() });
	for (side, faction) in [("horde", "Horde"), ("alliance", "Alliance")] {
		let file = format!("forever/{side}/50-60/03-winterspring.guide");
		let seed = std::fs::read_to_string(root.join("forge/seed/guides").join(&file)).unwrap();
		let mut tree = BTreeMap::from([(file.clone(), seed.clone())]);
		apply(&mut tree, std::slice::from_ref(&file), &HashSet::from([3444]), Some(faction), Records { places: None, guide_fixes: Some(&records) }, None);
		let step = tree[&file].split("\nstep ").find(|s| s.contains("collect 10556 quest 3444.1")).unwrap();
		assert!(step.contains("Marvon's Chest outside") && step.contains("door"), "{faction}: {step}");
		assert_eq!(without_tips(&tree[&file]), without_tips(&seed));
	}
}

#[test]
fn elwynn_binding_sends_the_warlock_down_to_the_circle_before_using_the_choker() {
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let all = document("data/guide-fixes.json");
	let records = json!({ "fixes": all["fixes"].as_array().unwrap().iter().filter(|r| r["issue"] == 5775).collect::<Vec<_>>() });
	for (file, expected_steps) in [("forever/alliance/human/01-elwynn-forest.guide", 1), ("forever/alliance/02-westfall.guide", 2)] {
		let seed = std::fs::read_to_string(root.join("forge/seed/guides").join(file)).unwrap();
		let mut tree = BTreeMap::from([(file.to_string(), seed.clone())]);
		apply(&mut tree, &[file.into()], &HashSet::from([1689]), Some("Alliance"), Records { guide_fixes: Some(&records), ..Records::default() }, None);
		let out = &tree[file];
		let steps = out.split("\nstep The Binding\n").skip(1);
		assert_eq!(steps.clone().count(), expected_steps, "{file}");
		for section in steps {
			let step = section.split("\nstep ").next().unwrap();
			let tip = step.lines().find(|line| line.trim_start().starts_with("tip ")).unwrap();
			assert!(tip.contains("stairs behind Gakin") && tip.contains("left") && tip.contains("summoning circle"), "{file}: {tip}");
			assert!(!tip.to_ascii_lowercase().contains("use the"), "{file}: tip repeats use row: {tip}");
		}
		assert_eq!(without_tips(out), without_tips(&seed));
	}
}

// BigEasy (#6517): Supplies and Studies (97663) pointed at the Dustbelcher camp in the east of the Badlands
// (62.0,70.2), which has the ogres but neither Etched Stone. The quest asks for ogres in the Dustbowl, where
// both stones stand beside the ogre camp (players' recordings: 30.21,58.25, 31.68,60.9 and 28.85,60.4).
#[test]
fn supplies_and_studies_is_done_in_the_dustbowl_6517() {
	let file = "forever/horde/30-40/06-badlands.guide";
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let before = std::fs::read_to_string(root.join("forge/seed/guides").join(file)).unwrap().replace("\r\n", "\n");
	let of = |doc: &str, key: &str| {
		let all = document(doc);
		json!({ key: all[key].as_array().unwrap().iter().filter(|r| r["issue"] == 6517).collect::<Vec<_>>() })
	};
	let (places, fixes) = (of("data/places.json", "places"), of("data/guide-fixes.json", "fixes"));
	let mut tree = BTreeMap::from([(file.to_string(), before.clone())]);
	let write = |tree: &mut BTreeMap<String, String>| apply(tree, &[file.into()], &HashSet::from([97663]), Some("Horde"), Records { places: Some(&places), guide_fixes: Some(&fixes) }, None);
	let rows = write(&mut tree);
	assert!(!rows.is_empty() && rows.iter().all(|r| r.state == "applied" || r.state == "redundant"), "{rows:?}");
	let after = tree[file].clone();
	let step = after.split("\nstep ").find(|s| s.lines().any(|l| l.trim_start().starts_with("complete 97663"))).unwrap();
	// The arrow: within the Dustbowl's ogre camp and stones (map 1418, x 28-32, y 56-61), not the eastern camp.
	let goal = step.lines().find(|l| l.trim_start().starts_with("complete 97663")).unwrap();
	let point: Vec<f64> = goal.split('@').nth(1).and_then(|p| p.split_whitespace().next()).unwrap_or("").split(',').filter_map(|n| n.parse().ok()).collect();
	assert!(point.len() == 2 && (28.0..=32.0).contains(&point[0]) && (56.0..=61.0).contains(&point[1]) && goal.contains(" map 1418"), "{goal}");
	let tip = step.lines().find_map(|l| l.trim_start().strip_prefix("tip ")).unwrap_or("");
	assert!(tip.contains("Dustbowl") && tip.contains("Etched Stones") && !tip.contains("Valley of Fangs"), "{tip}");
	let accept = after.lines().find(|l| l.trim_start().starts_with("accept 97663")).unwrap();
	assert!(accept.contains("Dustbowl") && !accept.contains("Agmond's End"), "{accept}");
	// Nothing else moves: the same goals in the same order, and a second write changes nothing.
	let goals = |text: &str| {
		text.lines()
			.filter(|l| l.starts_with("  ") && !l.trim_start().starts_with("tip "))
			.map(|l| l.split("--").next().unwrap().split(" @").next().unwrap().trim_end().to_string())
			.collect::<Vec<_>>()
	};
	assert_eq!(goals(&before), goals(&after));
	write(&mut tree);
	assert_eq!(tree[file], after);
}

#[test]
fn desolace_insane_druids_routes_through_the_barrow_den_entrance_first() {
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let all = document("data/guide-fixes.json");
	let records = json!({ "fixes": all["fixes"].as_array().unwrap().iter().filter(|r| {
		r["id"] == "6557-desolace-dor-danil-barrow-mouth"
	}).collect::<Vec<_>>() });
	let file = "forever/alliance/30-40/02-desolace.guide".to_string();
	let before = std::fs::read_to_string(root.join("guides").join(&file)).unwrap().replace("\r\n", "\n");
	let mut tree = BTreeMap::from([(file.clone(), before.clone())]);
	let rows = apply(&mut tree, std::slice::from_ref(&file), &HashSet::from([1012]), Some("Alliance"), Records { places: None, guide_fixes: Some(&records) }, None);
	let after = tree[&file].clone();
	let step = after.split("\nstep ").find(|s| s.lines().any(|l| l.trim_start().starts_with("kill 3940 "))).unwrap();
	let goal = |l: &str| l.split("--").next().unwrap().trim().to_string();
	let body: Vec<String> = step.lines().map(goal).filter(|l| l.starts_with("goto ") || l.starts_with("kill ")).collect();
	assert_eq!(
		body,
		[
			"goto 75.87,75.36 map 1440 live \"The Dor'Danil Barrow Den\"",
			"kill 3940 quest 1012.1 @77.2,74.0 map 1440",
			"kill 3941 quest 1012.2 @78.0,72.7 map 1440",
			"kill 3942 quest 1012.3 @75.1,74.2 map 1440",
		],
		"entrance waypoint precedes all three druids ({rows:?})"
	);
	assert!(step.contains("\n  tip South from Xavian to Dor'Danil Barrow Den:"), "preserves the step tip");
	let rows_again = apply(&mut tree, std::slice::from_ref(&file), &HashSet::from([1012]), Some("Alliance"), Records { places: None, guide_fixes: Some(&records) }, None);
	assert_eq!(tree[&file], after, "idempotent second apply ({rows_again:?})");
}

/// #6475: the Alliance Searing Gorge guide opened with the gryphon to Thelsamar and the ride through the
/// Badlands even for a character who could fly straight to Thorium Point.
#[test]
fn searing_gorge_opening_walk_is_only_for_a_character_without_thorium_point_6475() {
	const GUIDE: &str = "forever/alliance/40-50/06-searing-gorge.guide";
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let text = std::fs::read_to_string(root.join("guides").join(GUIDE)).unwrap().replace("\r\n", "\n");
	let all = document("data/guide-fixes.json");
	let record = all["fixes"].as_array().unwrap().iter().filter(|r| r["id"] == "6475-sg-thelsamar-way-only-without-thorium-point").cloned().collect::<Vec<_>>();
	let fixes = json!({ "fixes": record });
	let records = Records { guide_fixes: Some(&fixes), ..Default::default() };
	let mut tree: BTreeMap<String, String> = [(GUIDE.to_string(), text)].into_iter().collect();
	let written: Vec<String> = tree.keys().cloned().collect();
	apply(&mut tree, &written, &HashSet::new(), Some("Alliance"), records, None);
	let gated: Vec<&str> = tree[GUIDE].split("\nstep ").filter(|s| s.lines().any(|l| l.trim() == "when !taxi \"Thorium Point\"")).map(|s| s.lines().next().unwrap()).collect();
	assert_eq!(gated, ["To Ironforge", "Fly to Thelsamar", "Into Searing Gorge", "Searing Gorge"]);
}

#[test]
fn dwarf_shamans_visit_the_spirit_stone_and_gozwins_camp_in_one_trip_4677() {
	let all = document("data/guide-fixes.json");
	let records = json!({ "fixes": all["fixes"].as_array().unwrap().iter().filter(|r| r["issue"] == 4677).collect::<Vec<_>>() });
	// Exercise the original route as well as the seed that already carries the fix.
	let seed = r"guide forever/alliance/dwarf-gnome/01-dun-morogh

step Grelin Whitebeard
  collect 264356 quest 94373.1 only Shaman

step Grund and Gozwin
  accept 97277
  collect 277976 quest 97277
  kill 269075 quest 97277
  turnin 97277

step Call of Earth
  only Shaman
  turnin 94373
  accept 94374
  use 6635 @25.0,62.4
  turnin 94374
  accept 94375
  turnin 94375

step The tunnel
  turnin 282
";
	let file = "forever/alliance/dwarf/01-dun-morogh.guide";
	let gnome_file = "forever/alliance/gnome/01-dun-morogh.guide";
	let gnome = seed.replace("dwarf-gnome/", "gnome/");
	let mut tree = BTreeMap::from([(file.to_string(), seed.replace("dwarf-gnome/", "dwarf/")), (gnome_file.to_string(), gnome.clone())]);
	let write = |tree: &mut BTreeMap<String, String>| {
		apply(tree, &[file.into(), gnome_file.into()], &HashSet::from([97277, 94373, 94374, 94375]), Some("Alliance"), Records { places: None, guide_fixes: Some(&records) }, None)
	};
	let rows = write(&mut tree);
	assert_eq!(tree[gnome_file], gnome);
	let out = tree[file].clone();
	let mut rest = out.as_str();
	for goal in
		["collect 264356", "accept 97277", "turnin 94373", "accept 94374", "use 6635", "turnin 94374", "accept 94375", "collect 277976", "kill 269075", "turnin 97277", "turnin 94375", "turnin 282"]
	{
		rest = rest.split_once(goal).unwrap_or_else(|| panic!("missing or out of order: {goal}")).1;
	}
	assert!(rows.iter().all(|r| r.state == "applied"), "{rows:?}");
	for step in out.split("\nstep ") {
		if step.contains("turnin 94373") || step.contains("turnin 94375") || step.contains("use 6635") {
			assert!(step.contains("\n  only Shaman\n"));
		}
		if step.contains("accept 97277") || step.contains("collect 277976") {
			assert!(!step.contains("\n  only Shaman\n"));
		}
	}
	write(&mut tree);
	assert_eq!(tree[file], out);
	let shipped = include_str!("../../../../forge/seed/guides/forever/alliance/dwarf-gnome/01-dun-morogh.guide").replace("dwarf-gnome/", "dwarf/");
	tree.insert(file.to_string(), shipped.to_string());
	write(&mut tree);
	assert_eq!(tree[file], shipped);
}

// jvlar (#6748): The Black Shield's venom-sac step (1322.1) looped over one spot, the Darkfang Spider (4413) by
// Brackenwall (twice: 42.72,13.85 and 42.9,14.2), which has two spawns in Dustwallow Marsh, and the player found nothing there. Every Darkfang kind drops
// the sacs; the place record adds the two nearest Darkfang Lurker camps in the same woods to the loop, where players
// looted them (data/recorded/quests.json: 40.9,18.71 and 43.67,22.46).
#[test]
fn black_shield_venom_sacs_loop_over_the_lurker_camps_6748() {
	let file = "forever/horde/30-40/04-dustwallow-marsh.guide";
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
	let before = std::fs::read_to_string(root.join("forge/seed/guides").join(file)).unwrap().replace("\r\n", "\n");
	let all = document("data/places.json");
	let places = json!({ "places": all["places"].as_array().unwrap().iter().filter(|r| r["issue"] == 6748).collect::<Vec<_>>() });
	let step_of = |text: &str| text.split("\nstep ").find(|s| s.lines().any(|l| l.trim_start().starts_with("collect 5959 quest 1322.1"))).unwrap().to_string();
	let gotos = |step: &str| step.lines().filter(|l| l.trim_start().starts_with("goto ")).map(|l| l.trim().to_string()).collect::<Vec<_>>();
	assert_eq!(gotos(&step_of(&before)), ["goto 42.72,13.85 map 1445 r 30", "goto 42.9,14.2 map 1445 r 30"], "the seed loops over the one Darkfang Spider spawn");
	let mut tree = BTreeMap::from([(file.to_string(), before.clone())]);
	let write = |tree: &mut BTreeMap<String, String>| apply(tree, &[file.into()], &HashSet::from([1322]), Some("Horde"), Records { places: Some(&places), guide_fixes: None }, None);
	let rows = write(&mut tree);
	assert!(rows.len() == 1 && rows[0].state == "applied", "{rows:?}");
	let after = tree[file].clone();
	let step = step_of(&after);
	assert_eq!(gotos(&step), ["goto 42.72,13.85 map 1445 era", "goto 40.9,18.71 map 1445 era", "goto 43.67,22.46 map 1445 era"], "{step}");
	assert!(step.contains("  loop\n  goto 42.72,13.85"), "{step}");
	// Outside the step nothing moves, and a second write changes nothing.
	let rest = |text: &str| text.split("\nstep ").filter(|s| !s.contains("collect 5959 quest 1322.1")).map(str::to_string).collect::<Vec<_>>();
	assert_eq!(rest(&before), rest(&after));
	let again = write(&mut tree);
	assert_eq!(tree[file], after);
	assert!(again.iter().all(|r| r.state == "redundant"), "{again:?}");
	// The Alliance routes do not take the record.
	let mut alliance = BTreeMap::from([(file.to_string(), before.clone())]);
	apply(&mut alliance, &[file.into()], &HashSet::from([1322]), Some("Alliance"), Records { places: Some(&places), guide_fixes: None }, None);
	assert_eq!(alliance[file], before);
}
