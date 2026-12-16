// Implement Workbench engine: mana circuits for magic implements.
// Pure logic, no DOM. Exposes window.IW (or module.exports in node).
(function (root) {
'use strict';

// Spell-point cost of a slot (house rule: spell points). Index = spell level, 0 = cantrip.
const COST = [0.5, 2, 3, 5, 6, 7, 9, 10, 11, 13];
const ORD = ['cantrip', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];
const DMG_EL = ['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'radiant', 'necrotic', 'force', 'psychic'];
const BASE_DC = 13, BASE_ATK = 5;
const MANA_PER_SP = 60;
// Crystal grades: mana per second (placeholder values, tune later)
const CRYSTALS = [[0.25, '0.25 mana/s · chip crystal'], [0.5, '0.5 mana/s · shard crystal (rare)'], [1, '1 mana/s · rod crystal (very rare)'], [2, '2 mana/s · cut crystal (legendary)'], [5, '5 mana/s · pillar crystal (city-grade)'], [15, '15 mana/s · tuned city crystal (priceless)']];
// dragon systems: amplify mana and attune it, at the cost of heat
// Monster cores, matching the DnD Codex: a core holds (CR - 5) x quality SP (rounded down) and sells for
// 2 gp per lb x its weight (5 lb x size^3) x 2^(CR / 3) x a quality multiplier.
const CORE_SIZES = ['Small', 'Medium', 'Large', 'Huge', 'Gargantuan'], CORE_SIZE_N = { Small: 0.5, Medium: 1, Large: 2, Huge: 3, Gargantuan: 4 };
const CORE_Q = [['crude', 'Crude'], ['poor', 'Poor'], ['common', 'Common'], ['fine', 'Fine'], ['exquisite', 'Exquisite']];
const CORE_Q_SP = { crude: 0.5, poor: 0.75, common: 1, fine: 1.25, exquisite: 1.5 }, CORE_Q_GP = { crude: 0.3, poor: 0.7, common: 1, fine: 2, exquisite: 2 };
const coreSP = p => Math.max(0, Math.floor((Math.max(6, +p.cr || 11) - 5) * (CORE_Q_SP[p.quality] || 1) + 1e-9));
const coreGp = p => Math.round(2 * 5 * Math.pow(CORE_SIZE_N[p.size] || 1, 3) * Math.pow(2, (+p.cr || 11) / 3) * (CORE_Q_GP[p.quality] || 1));
const QUALITY = [['crude', 'Crude · ×2'], ['poor', 'Poor · ×4'], ['normal', 'Normal · ×8'], ['fine', 'Fine · ×16'], ['exquisite', 'Exquisite · ×32']];
const QMULT = { crude: 2, poor: 4, normal: 8, fine: 16, exquisite: 32 }, QGP = { crude: 100, poor: 300, normal: 1200, fine: 5000, exquisite: 20000 }, QNAME = { crude: 'Crude', poor: 'Poor', normal: 'Normal', fine: 'Fine', exquisite: 'Exquisite' };
const isTrig = t => t === 'switch' || t === 'sigswitch' || t === 'smarttrig';
const COOLABLE = ['organ', 'venting', 'ignition', 'battery', 'cap', 'slot', 'ccell', 'smartsplit', 'psensor', 'csensor', 'ssensor'];
const HEAT_SHARE = { crude: 0.40, poor: 0.30, normal: 0.20, fine: 0.15, exquisite: 0.10 };   // share of the extra mana a dragon system makes that turns to heat: better organs run cooler
const heatShare = q => HEAT_SHARE[q] != null ? HEAT_SHARE[q] : 0.2;
const ATTUNE = { organ: 'charged', venting: 'frozen', ignition: 'heated' };
const ATT_EL = { charged: 'lightning', frozen: 'cold', heated: 'fire' };
const ATT_SPELLS = { charged: [], frozen: [], heated: [] };   // attuned mana can't shape any spell from a Spell Matrix
const ATT_RUNES = { charged: ['discharge'], frozen: ['frostrune'], heated: ['flamerune'] };   // each attunement has exactly one output
const ATT_OUT = { charged: 'Discharge Rune', frozen: 'Frost Rune, Active Cooler, Cryo Lock or Cooling Support', heated: 'Flame Rune or Warming Support' };
const COOLER_SIZES = [1, 2, 3, 5, 10];   // one cooler tops out at 10 heat/s; more cooling means more coolers joined by a Cooling Junction
const CELL_ATT_LOSS = 0.5, CELL_ATT_DRAIN = 1;   // a Mana Cell holding attuned mana: half of what comes in turns to heat, and the store drains 1 mana/s as heat
const UNSTABLE_AFTER = 60;   // s: a Charge Cell holding attuned (dragon) mana leaks it after this long unless a Cryo Lock holds it
const SUPPORT_DRAW = { attuned: 0.05, plain: 0.15 };  // mana/s for Warming / Cooling Support
const CRYO_DRAW = 0.05;       // mana/s of frozen mana a Cryo Lock uses
const SMART_HEAT = 0.05;      // share of the mana a Smart Splitter routes that turns to heat
const RUNE_SPELL = { discharge: 'discharge', frostrune: 'frostdis', flamerune: 'flamedis' };
const isDragon = t => !!ATTUNE[t];
const CRYSTAL_GP = { 0.25: 50, 0.5: 5000, 1: 40000, 2: 250000, 5: 2000000, 15: 25000000 };
function dur(sec) { if (!isFinite(sec)) return 'never'; if (sec <= 0) return 'instantly'; if (sec < 1) return 'under a second'; if (sec < 90) return Math.round(sec) + ' s'; if (sec < 5400) return Math.round(sec / 60) + ' min'; if (sec < 86400 * 2) return (Math.round(sec / 360) / 10) + ' h'; return (Math.round(sec / 8640) / 10) + ' days'; }

// ---------------------------------------------------------------- spells
// costs: per-tier mana (tier 0 = base). For cantrips tiers are the caster-level steps (1/5/11/17).
const CANTRIP_COSTS = [0.5, 1.5, 2.5, 3.5];
// a damage cantrip only grows as far as the pattern engraved in its matrix allows; finer patterns cost far more
const CANTRIP_PATTERNS = ['Basic (as a 1st-level caster)', 'Refined (up to a 5th-level caster)', 'Master (up to an 11th-level caster)', 'Grand (up to a 17th-level caster)'];
const CANTRIP_GP = [30, 150, 600, 2400];
const CANTRIP_TIER = ['as a 1st-level caster', 'as a 5th-level caster', 'as an 11th-level caster', 'as a 17th-level caster'];
const SPELLS = {
  firebolt: { name: 'Fire Bolt', lvl: 0, range: '120 ft', target: 'one creature or object', roll: 'atk', dice: [1, 10], dtype: 'fire', cscale: true,
    say: r => `Flings a mote of ${r.dtype} at ${r.target} within ${r.range}. Ranged spell attack (${r.atk}); on a hit it deals ${r.dmg} ${r.dtype} damage.${r.dtype === 'fire' ? ' An unattended flammable object it hits catches fire.' : ''}` },
  rayoffrost: { dur: 6, name: 'Ray of Frost', lvl: 0, range: '60 ft', target: 'one creature', roll: 'atk', dice: [1, 8], dtype: 'cold', cscale: true,
    say: r => `A pale beam strikes ${r.target} within ${r.range}. Ranged spell attack (${r.atk}); on a hit it deals ${r.dmg} ${r.dtype} damage and the target's speed drops by 10 ft until the start of the wielder's next turn.` },
  shockinggrasp: { name: 'Shocking Grasp', lvl: 0, range: 'Touch', target: 'one creature', roll: 'atk', dice: [1, 8], dtype: 'lightning', cscale: true,
    say: r => `Arcs ${r.dtype} into ${r.target} (${r.range}). Melee spell attack (${r.atk}, advantage against metal armour); on a hit it deals ${r.dmg} ${r.dtype} damage and the target can't take reactions until its next turn.` },
  sacredflame: { name: 'Sacred Flame', lvl: 0, range: '60 ft', target: 'one creature you can see', roll: 'save', save: 'Dexterity', dice: [1, 8], dtype: 'radiant', cscale: true,
    say: r => `Flame-like light descends on ${r.target} within ${r.range}. ${r.save} save (${r.dc}); on a failure it takes ${r.dmg} ${r.dtype} damage. Cover doesn't help.` },
  sparethedying: { name: 'Spare the Dying', lvl: 0, range: 'Touch', target: 'one living creature at 0 HP', costs: [0.5],
    say: r => `Touching ${r.target} stabilises it. No effect on undead or constructs.` },
  message: { dur: 6, name: 'Message', lvl: 0, range: '120 ft', target: 'one creature', costs: [0.5], wave: true,
    say: r => r.network
      ? `Opens a telepathic line to another transponder on the local network (${r.range}). The wielder speaks quietly and the holder hears it in their mind and can answer${r.sustain ? '; the line stays open like a call for up to ' + r.sustain : ' once'}.`
      : `Whispers a message to ${r.target} within ${r.range}; only the target hears it and can whisper a reply${r.sustain ? '. The link stays open for up to ' + r.sustain : ''}.` },
  light: { dur: 3600, name: 'Light', lvl: 0, range: 'Touch', target: 'one object no larger than 10 ft', costs: [0.5],
    say: r => `${r.target[0].toUpperCase() + r.target.slice(1)} sheds bright light in a 20 ft radius and dim light 20 ft beyond for 1 hour.` },
  mending: { name: 'Mending', lvl: 0, range: 'Touch', target: 'one object', costs: [0.5],
    say: r => `Repairs a single break or tear in ${r.target} no larger than 1 ft in any dimension.` },
  magehand: { dur: 60, name: 'Mage Hand', lvl: 0, range: '30 ft', target: 'a point in range', costs: [0.5],
    say: r => `A spectral hand appears within ${r.range} for 1 minute. It can lift up to 10 lb, open doors and manipulate objects, but can't attack.` },
  magicmissile: { scales: true, name: 'Magic Missile', lvl: 1, range: '120 ft', target: 'creatures you can see', roll: 'auto', dtype: 'force',
    say: r => { const n = 3 + r.up; return `Fires ${n} glowing darts at ${r.target} within ${r.range}. Each dart hits automatically for 1d4 + 1 ${r.dtype} damage (darts can be split between targets).`; } },
  curewounds: { name: 'Cure Wounds', lvl: 1, range: 'Touch', target: 'one creature', heal: [1, 8], hup: 1,
    say: r => `Restores ${r.heal} hit points to ${r.target} (${r.range}). An implement has no spellcasting modifier, so nothing is added. No effect on undead or constructs.` },
  healingword: { name: 'Healing Word', lvl: 1, range: '60 ft', target: 'one creature you can see', heal: [1, 4], hup: 1, time: 'bonus action',
    say: r => `Restores ${r.heal} hit points to ${r.target} within ${r.range}. No effect on undead or constructs.` },
  burninghands: { name: 'Burning Hands', lvl: 1, range: 'Self (15 ft cone)', target: 'each creature in the cone', roll: 'save', save: 'Dexterity', dice: [3, 6], up: 1, dtype: 'fire', half: true,
    say: r => `A sheet of ${r.dtype} erupts in a 15 ft cone. ${r.save} save (${r.dc}): ${r.dmg} ${r.dtype} damage, half on a success.` },
  thunderwave: { name: 'Thunderwave', lvl: 1, range: 'Self (15 ft cube)', target: 'each creature in the cube', roll: 'save', save: 'Constitution', dice: [2, 8], up: 1, dtype: 'thunder', half: true,
    say: r => `A wave of force bursts out in a 15 ft cube. ${r.save} save (${r.dc}): ${r.dmg} ${r.dtype} damage and pushed 10 ft away; half damage and no push on a success.` },
  shield: { dur: 6, name: 'Shield', lvl: 1, range: 'Self', target: 'the wielder', time: 'reaction',
    say: r => `An invisible barrier grants +5 AC until the start of the wielder's next turn, including against the triggering attack, and blocks Magic Missile.` },
  sleep: { dur: 60, name: 'Sleep', lvl: 1, range: '90 ft', target: 'creatures in a 20 ft radius', sleepHP: [5, 8], sup: 2,
    say: r => `Rolls ${r.sleep} — creatures in a 20 ft radius within ${r.range} fall asleep in order of lowest current HP until the total is spent (1 minute).` },
  scorchingray: { scales: true, name: 'Scorching Ray', lvl: 2, range: '120 ft', target: 'one or more targets', roll: 'atk', dice: [2, 6], dtype: 'fire',
    say: r => { const n = 3 + r.up; return `Creates ${n} rays aimed at ${r.target} within ${r.range}. Ranged spell attack per ray (${r.atk}); each hit deals ${r.dmg} ${r.dtype} damage.`; } },
  vortexwarp: { scales: true, name: 'Vortex Warp', lvl: 2, range: '90 ft', target: 'one creature you can see', transfer: true,
    say: r => {
      if (r.network) return `Wraps ${r.target} in a vortex and lets it ride the local signal to the recipient's transponder, arriving within 5 ft of it. Because the target travels along the wave rather than through space, distance adds no cost.`;
      const dist = 90 + 30 * r.up;
      return `Teleports ${r.target} (${r.range}) to an unoccupied space within ${dist} ft that the wielder can see.${r.objectOnly ? '' : ' An unwilling creature makes a Constitution save (' + r.dc + ') to resist.'}`;
    } },
  fireball: { name: 'Fireball', lvl: 3, range: '150 ft', target: 'each creature in a 20 ft radius', roll: 'save', save: 'Dexterity', dice: [8, 6], up: 1, dtype: 'fire', half: true,
    say: r => `A bead of flame blossoms at a point within ${r.range}. ${r.save} save (${r.dc}): ${r.dmg} ${r.dtype} damage in a 20 ft radius, half on a success.` },
  lightningbolt: { name: 'Lightning Bolt', lvl: 3, range: 'Self (100 ft line)', target: 'each creature in a 100 ft line', roll: 'save', save: 'Dexterity', dice: [8, 6], up: 1, dtype: 'lightning', half: true,
    say: r => `A 100 ft long, 5 ft wide stroke of ${r.dtype}. ${r.save} save (${r.dc}): ${r.dmg} ${r.dtype} damage, half on a success.` },
  sending: { dur: 6, name: 'Sending', lvl: 3, range: 'Unlimited', target: 'one creature you are familiar with', wave: true,
    say: r => `Sends a message of 25 words or fewer to ${r.target}; they hear it in their mind and can reply in the same way.` },
  prestidigitation: { dur: 3600, name: 'Prestidigitation', lvl: 0, range: '10 ft', target: 'a point within range', costs: [0.5], projectile: true,
    say: r => `A minor trick: among its options, it conjures a nonmagical trinket that fits in the hand and lasts until the end of the wielder's next turn. Feed it into a Discharge Rune and that trinket becomes the projectile.` },
  detectthoughts: { dur: 60, name: 'Detect Thoughts', lvl: 2, conc: true, range: 'Self (30 ft)', target: 'one creature',
    say: r => `Reads the surface thoughts of ${r.target}.${r.inner ? ' Through a pilot link, the implement takes those intentions as commands and moves as the pilot thinks.' : ''}` },
  detectmagic: { dur: 600, name: 'Detect Magic', lvl: 1, conc: true, range: 'Self (30 ft)', target: 'magic within 30 ft',
    say: r => `Senses magic within 30 ft and shows the aura of every circle and circuit${r.inner ? ', so a cracked or broken circuit on the plates stands out' : ''}.` },
  telekinesis: { dur: 600, name: 'Telekinesis', lvl: 5, conc: true, range: '60 ft', target: 'an object of up to 1,000 lb',
    say: r => `Moves ${r.target} up to 30 ft in any direction each round.` },
  enhanceability: { dur: 3600, name: 'Enhance Ability (Bull\'s Strength)', lvl: 2, conc: true, range: 'Touch', target: 'one creature',
    say: r => `${r.target[0].toUpperCase() + r.target.slice(1)} has advantage on Strength checks, and its carrying capacity doubles.` },
  longstrider: { dur: 3600, name: 'Longstrider', lvl: 1, range: 'Touch', target: 'one creature',
    say: r => `${r.target[0].toUpperCase() + r.target.slice(1)}'s speed increases by 10 ft for 1 hour.` },
  jump: { dur: 60, name: 'Jump', lvl: 1, range: 'Touch', target: 'one creature',
    say: r => `${r.target[0].toUpperCase() + r.target.slice(1)}'s jump distance is tripled for 1 minute.` },
  moldearth: { dur: 3600, name: 'Mold Earth', lvl: 0, range: '30 ft', target: 'loose earth in a 5 ft cube', costs: [0.5],
    say: r => `Excavates, shifts or reshapes loose earth (not solid stone) in a 5 ft cube.` },
  stoneshape: { name: 'Stone Shape', lvl: 4, range: 'Touch', target: 'a section of stone no more than 5 ft in any dimension',
    say: r => `Reforms ${r.inner ? 'a cracked stone plate of the implement' : r.target} into any shape, making it whole again.` },
  gust: { name: 'Gust', lvl: 0, range: '30 ft', target: 'a 5 ft cube of air', costs: [0.5],
    say: r => r.inner ? 'A steady push of air keeps air moving through the implement\'s filter.' : `A blast of air pushes ${r.target} or a Medium creature 5 ft.` },
  purifyfood: { name: 'Purify Food and Drink', lvl: 1, range: '10 ft', target: 'food, drink (and, in a filter, air) within a 5 ft sphere',
    say: r => `Removes poison and disease from ${r.inner ? 'the air passing through the filter, so the pilot breathes clean air' : r.target}.` },
  protpoison: { dur: 3600, name: 'Protection from Poison', lvl: 2, range: 'Touch', target: 'one creature',
    say: r => `Neutralises any poison on ${r.target}; for 1 hour it has advantage on saves against being poisoned and resistance to poison damage.` },
  stoneskin: { dur: 3600, name: 'Stoneskin', lvl: 4, conc: true, range: 'Touch', target: 'one creature',
    say: r => `${r.target[0].toUpperCase() + r.target.slice(1)} has resistance to nonmagical bludgeoning, piercing and slashing damage.` },
  shieldoffaith: { dur: 600, name: 'Shield of Faith', lvl: 1, conc: true, range: '60 ft', target: 'one creature',
    say: r => `A shimmering field gives ${r.target} +2 AC.` },
  protenergy: { dur: 3600, name: 'Protection from Energy', lvl: 3, conc: true, range: 'Touch', target: 'one creature',
    say: r => `${r.target[0].toUpperCase() + r.target.slice(1)} has resistance to one damage type: acid, cold, fire, lightning or thunder.` },
  armorofagathys: { scales: true, dur: 3600, name: 'Armor of Agathys', lvl: 1, range: 'Self', target: 'the caster',
    say: r => `${5 * r.level} temporary hit points for 1 hour; while they last, a creature that hits in melee takes ${5 * r.level} cold damage.` },
  huntersmark: { dur: 3600, name: 'Hunter\'s Mark', lvl: 1, conc: true, range: '90 ft', target: 'one creature you can see',
    say: r => `Marks ${r.inner ? 'a target the pilot chooses' : r.target}: weapon hits against it deal an extra 1d6 damage, and Wisdom (Perception or Survival) checks to find it have advantage.` },
  detectevil: { dur: 600, name: 'Detect Evil and Good', lvl: 1, conc: true, range: 'Self (30 ft)', target: 'creatures within 30 ft',
    say: r => `Senses aberrations, celestials, elementals, fey, fiends and undead within 30 ft, and where they are${r.inner ? ', shown on the pilot\'s display as threats' : ''}.` },
  seeinvis: { dur: 3600, name: 'See Invisibility', lvl: 2, range: 'Self', target: 'the caster',
    say: r => `For 1 hour ${r.inner ? 'the pilot sees' : 'you see'} invisible creatures and objects and into the Ethereal Plane.` },
  darkvision: { dur: 28800, name: 'Darkvision', lvl: 2, range: 'Touch', target: 'one willing creature',
    say: r => `${r.target[0].toUpperCase() + r.target.slice(1)} has darkvision out to 60 ft for 8 hours.` },
  drune: { name: 'Damage Rune', lvl: 0, rune: true, range: '60 ft', target: 'one creature', costs: [1] },
  concussion: { name: 'Concussion', lvl: 0, rune: true, range: 'Self', target: 'varies', costs: [1] },
  discharge: { name: 'Charged Discharge', lvl: 0, rune: true, range: '60 ft', target: 'one creature', costs: [2] },
  frostdis: { name: 'Frost Discharge', lvl: 0, rune: true, range: '60 ft', target: 'one creature', costs: [2] },
  flamedis: { name: 'Flame Discharge', lvl: 0, rune: true, range: '60 ft', target: 'one creature', costs: [2] },
  // Rune effects (not PHB spells): produced by rune components, not by a Spell Matrix.
  resus: { name: 'Resuscitation', lvl: 0, rune: true, range: 'Touch (5 ft)', target: 'one unconscious creature at 0 hit points', costs: [2, 4, 6, 8],
    say: r => `The combined jolt restarts ${r.target}: it regains 1 hit point and gains ${r.tier + 1}d6 temporary hit points.` },
  jolt: { name: 'Raw Jolt', lvl: 0, rune: true, range: 'Touch (5 ft)', target: 'one creature', costs: [2, 4, 6, 8], dtype: 'lightning',
    say: r => `Without life essence the rune can only shock: ${r.target} takes ${r.tier + 1}d6 lightning damage. It does not stabilise.` },
};
const SPELL_ORDER = Object.keys(SPELLS).filter(k => !SPELLS[k].rune);
const BUILTIN = Object.assign({}, SPELLS);   // the spells as shipped; edits are layered over these
// ---- custom spells (added by the user; keys start with "x-")
const DUR_OPTS = [[0, 'Instantaneous'], [6, '1 round'], [60, '1 minute'], [600, '10 minutes'], [3600, '1 hour'], [28800, '8 hours'], [86400, '24 hours']];
const DTYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
// ---- materials: what sensors can recognise; each keeps a fixed ID that packets and filters use
const MAT_STATES = ['solid', 'liquid', 'gas'];
const MAT_CATS = ['metal', 'stone', 'mineral', 'crystal', 'liquid', 'gas', 'other'];
const MATERIAL_SEED = [
  ['MAT-IRON', 'Iron', 'solid', 'metal'], ['MAT-STEEL', 'Steel', 'solid', 'metal'], ['MAT-SILVER', 'Silver', 'solid', 'metal'], ['MAT-GOLD', 'Gold', 'solid', 'metal'],
  ['MAT-COPPER', 'Copper', 'solid', 'metal'], ['MAT-LEAD', 'Lead', 'solid', 'metal'], ['MAT-STONE', 'Stone', 'solid', 'stone'], ['MAT-GLASS', 'Glass', 'solid', 'mineral'],
  ['MAT-CERAMIC', 'Ceramic', 'solid', 'mineral'], ['MAT-WATER', 'Water', 'liquid', 'liquid'], ['MAT-MANACRYSTAL', 'Mana Crystal', 'solid', 'crystal']].map(([id, name, state, cat]) => ({ id, name, state, cat, notes: '' }));
const MATERIALS = {};
function cleanMaterial(x) {
  if (!x || typeof x !== 'object') return null; const name = String(x.name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40); if (!name) return null;
  const id = /^MAT-[A-Z0-9-]{1,32}$/.test(String(x.id || '')) ? String(x.id) : 'MAT-' + (name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'X');
  const o = { id, name, state: MAT_STATES.includes(x.state) ? x.state : 'solid', cat: MAT_CATS.includes(x.cat) ? x.cat : 'other', notes: String(x.notes || '').slice(0, 300) };
  if (typeof x.updated === 'string' && x.updated.length < 40) o.updated = x.updated; return o;
}
// replace the material list; refreshes every material setting on sensors and filters
function registerMaterials(list) {
  for (const k of Object.keys(MATERIALS)) delete MATERIALS[k]; const out = [];
  for (const x of Array.isArray(list) ? list : []) { const o = cleanMaterial(x); if (!o || MATERIALS[o.id]) continue; MATERIALS[o.id] = o; out.push(o); }
  const opts = Object.values(MATERIALS).sort((a, b) => a.name.localeCompare(b.name)).map(m => [m.id, m.name]);
  for (const t of ['csensor', 'ssensor']) if (COMP[t]) { const sp = COMP[t].params.mat; sp.opts.length = 0; for (const o of opts.length ? opts : [['MAT-IRON', 'Iron']]) sp.opts.push(o); sp.def = sp.opts[0][0]; }
  return out;
}
const matName = id => (MATERIALS[id] && MATERIALS[id].name) || id || '?';
const SENSE_RANGES = [[30, '30 ft'], [60, '60 ft'], [120, '120 ft'], [300, '300 ft']];
const SENSE_GP = { 30: 50, 60: 140, 120: 400, 300: 1600 };
const SENSE_STEP = { 30: 0, 60: 1, 120: 2, 300: 3 };
const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
const SAVES = ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma'];
const txt = (v, n, d) => { const s = String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n); return s || d; };
const int = (v, lo, hi, d) => { const n = Math.round(+v); return isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
function cleanSpell(x) {
  if (!x || typeof x !== 'object') return null;
  if (x.deleted && BUILTIN[x.id] && !BUILTIN[x.id].rune) return Object.assign({ id: String(x.id), deleted: true }, typeof x.updated === 'string' && x.updated.length < 40 ? { updated: x.updated } : {});
  const name = txt(x.name, 60, ''); if (!name) return null;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'spell';
  const id = BUILTIN[x.id] && !BUILTIN[x.id].rune ? String(x.id) : /^x-[a-z0-9-]{1,48}$/.test(String(x.id || '')) ? String(x.id) : 'x-' + slug;
  const effect = ['none', 'atk', 'save', 'auto', 'heal'].includes(x.effect) ? x.effect : 'none';
  const o = { id, name, lvl: int(x.lvl, 0, 9, 1), conc: !!x.conc, dur: DUR_OPTS.some(d => d[0] === +x.dur) ? +x.dur : 0,
    time: ['action', 'bonus action', 'reaction', '1 minute', '10 minutes'].includes(x.time) ? x.time : 'action',
    range: txt(x.range, 40, 'Self'), target: txt(x.target, 80, 'one creature'), effect,
    save: SAVES.includes(x.save) ? x.save : 'Dexterity', half: !!x.half,
    dn: int(x.dn, 1, 40, 1), ds: [4, 6, 8, 10, 12].includes(+x.ds) ? +x.ds : 6, dtype: DTYPES.includes(x.dtype) ? x.dtype : 'fire',
    up: int(x.up, 0, 10, 0), desc: txt(x.desc, 600, '') };
  if (typeof x.updated === 'string' && x.updated.length < 40) o.updated = x.updated;
  return o;
}
function spellFrom(o) {
  const sp = { name: o.name, lvl: o.lvl, range: o.range, target: o.target, custom: o, time: o.time };
  if (o.dur) sp.dur = o.dur; if (o.conc) sp.conc = true;
  if (o.effect === 'atk' || o.effect === 'save' || o.effect === 'auto') { sp.roll = o.effect; sp.dice = [o.dn, o.ds]; sp.dtype = o.dtype; if (o.effect === 'save') { sp.save = o.save; sp.half = o.half; }
    if (o.lvl === 0) sp.cscale = true; else if (o.up) sp.up = o.up; }
  if (o.effect === 'heal') { sp.heal = [o.dn, o.ds]; if (o.lvl > 0 && o.up) sp.hup = o.up; }
  if (o.lvl === 0 && !sp.cscale) sp.costs = [0.5];   // damage cantrips scale with SP like the built-in ones (CANTRIP_COSTS)
  const durTxt = o.dur ? ` ${o.conc ? 'Concentration, up to' : 'Lasts'} ${(DUR_OPTS.find(d => d[0] === o.dur) || [0, ''])[1].toLowerCase()}.` : '';
  sp.say = r => { let m = '';
    if (o.effect === 'atk') m = ` Spell attack (${r.atk}); on a hit it deals ${r.dmg} ${r.dtype} damage.`;
    else if (o.effect === 'save') m = ` ${r.areaSave ? 'Each target' : 'The target'} makes a ${o.save} saving throw (${r.dc}), taking ${r.dmg} ${r.dtype} damage on a failure${o.half ? ', or half as much on a success' : ''}.`;
    else if (o.effect === 'auto') m = ` It deals ${r.dmg} ${r.dtype} damage, with no roll needed.`;
    else if (o.effect === 'heal') m = ` It restores ${r.heal} hit points.`;
    return `${o.desc ? o.desc.replace(/\s*$/, '') + (/[.!?]$/.test(o.desc.trim()) ? '' : '.') + ' ' : ''}Affects ${r.target} (${r.range}).${m}${durTxt}`.replace(/\s+/g, ' ').trim(); };
  return sp;
}
// the editable form of a spell (a built-in one, or one added by the user)
function recordOf(id, original) {
  if (!original && SPELLS[id] && SPELLS[id].custom) return Object.assign({}, SPELLS[id].custom);
  const sp = BUILTIN[id];
  if (!sp) return null;
  const effect = sp.heal ? 'heal' : ['atk', 'save', 'auto'].includes(sp.roll) ? sp.roll : 'none';
  const dice = sp.heal || sp.dice || [1, 6];
  return { id, name: sp.name, lvl: sp.lvl, conc: !!sp.conc, dur: DUR_OPTS.some(d => d[0] === sp.dur) ? sp.dur : 0, time: sp.time || 'action', range: sp.range || 'Self', target: sp.target || 'one creature',
    effect, save: SAVES.includes(sp.save) ? sp.save : 'Dexterity', half: !!sp.half, dn: dice[0] || 1, ds: [4, 6, 8, 10, 12].includes(dice[1]) ? dice[1] : 6, dtype: DTYPES.includes(sp.dtype) ? sp.dtype : 'fire',
    up: sp.up || sp.hup || 0, desc: '' };
}
// a built-in spell with the user's edits on top: wording and special behaviour are kept unless the rules or description change
function applyEdit(id, o) {
  const base = BUILTIN[id], d = recordOf(id), sp = Object.assign({}, base, { name: o.name, lvl: o.lvl, range: o.range, target: o.target, time: o.time, custom: o, edited: true });
  if (o.conc) sp.conc = true; else delete sp.conc;
  if (o.dur) sp.dur = o.dur; else delete sp.dur;
  if (o.lvl !== base.lvl) { delete sp.costs; if (o.lvl === 0 && !base.cscale) sp.costs = [0.5]; }
  const mech = ['effect', 'dn', 'ds', 'dtype', 'save', 'half', 'up'].some(k => o[k] !== d[k]);
  if (mech || o.desc) { const g = spellFrom(o); for (const k of ['roll', 'dice', 'dtype', 'save', 'half', 'heal', 'up', 'hup', 'cscale', 'scales', 'costs']) delete sp[k];
    for (const k of ['roll', 'dice', 'dtype', 'save', 'half', 'heal', 'up', 'hup', 'cscale', 'costs']) if (g[k] !== undefined) sp[k] = g[k];
    if (o.lvl !== base.lvl || mech) { if (g.costs) sp.costs = g.costs; } else if (base.costs) sp.costs = base.costs;
    // the original wording reads its numbers from the roll, so it stays right while the kind of effect is unchanged
    if (o.desc || o.effect !== d.effect || !(base.dice || base.heal)) sp.say = g.say; }
  return sp;
}
// apply the user's spell list (edits to built-in spells and spells they added); returns the cleaned list
function registerSpells(list) {
  for (const k of Object.keys(SPELLS)) if (!BUILTIN[k]) delete SPELLS[k];
  for (const k of Object.keys(BUILTIN)) SPELLS[k] = BUILTIN[k];
  const out = [], seen = new Set();
  for (const x of Array.isArray(list) ? list : []) { const o = cleanSpell(x); if (!o || seen.has(o.id)) continue;
    if (o.deleted) { seen.add(o.id); delete SPELLS[o.id]; out.push(o); continue; }
    if (BUILTIN[o.id]) { seen.add(o.id); SPELLS[o.id] = applyEdit(o.id, o); out.push(o); continue; }
    if (SPELLS[o.id]) continue; seen.add(o.id); SPELLS[o.id] = spellFrom(o); out.push(o); }
  SPELL_ORDER.length = 0; for (const k of Object.keys(SPELLS)) if (!SPELLS[k].rune) SPELL_ORDER.push(k);
  { const lv = SPELL_ORDER.filter(k => SPELLS[k].lvl > 0), ct = SPELL_ORDER.filter(k => !SPELLS[k].lvl);
    COMP.matrix.params.spell.def = SPELLS.magicmissile && SPELLS.magicmissile.lvl > 0 ? 'magicmissile' : lv[0] || 'magicmissile';
    const o1 = COMP.matrix.params.spell.opts; o1.length = 0; for (const k of lv) o1.push([k, `${SPELLS[k].name} (${ORD[SPELLS[k].lvl]})`]);
    COMP.cmatrix.params.spell.def = SPELLS.firebolt && !SPELLS.firebolt.lvl ? 'firebolt' : ct[0] || 'firebolt';
    const o2 = COMP.cmatrix.params.spell.opts; o2.length = 0; for (const k of ct) o2.push([k, SPELLS[k].name]); }
  return out;
}
// every spell for the Spells menu: built-in (edited or not) and added
function spellCatalog() { return SPELL_ORDER.map(id => ({ id, rec: recordOf(id), builtin: !!BUILTIN[id], edited: !!(BUILTIN[id] && SPELLS[id] !== BUILTIN[id]) })); }
// the built-in wording of a spell, shown when no description of its own is set
function spellWording(id) { const sp = SPELLS[id]; if (!sp || !sp.say) return '';
  try { return sp.say({ target: sp.target, range: sp.range, dtype: sp.dtype, atk: '+5', dc: 'DC 13', dmg: sp.dice ? sp.dice[0] + 'd' + sp.dice[1] : '', heal: sp.heal ? sp.heal[0] + 'd' + sp.heal[1] : '', up: 0, level: sp.lvl || 1, tier: 0, sustain: '', inner: false, network: false, save: sp.save }); } catch (e) { return ''; } }
const customSpells = () => Object.values(SPELLS).filter(s => s.custom).map(s => s.custom);

function tierCosts(sp) {
  if (sp.costs) return sp.costs.slice();
  if (sp.lvl === 0 && sp.cscale) return CANTRIP_COSTS.slice();
  if (sp.lvl === 0) return [1];
  return COST.slice(sp.lvl);
}

// ---------------------------------------------------------------- items & context for the test bench
const ITEMS = {
  letter: { name: 'Sealed letter', size: 0 },
  parcel: { name: 'Small parcel (≤5 lb)', size: 1 },
  crate: { name: 'Crate (≤50 lb)', size: 2 },
  dagger: { name: 'Plain dagger', size: 1, harmful: true },
  poison: { name: 'Vial of poison', size: 1, harmful: true },
  potion: { name: 'Potion of Healing', size: 1, magic: true },
  magicsword: { name: '+1 longsword', size: 2, harmful: true, magic: true },
  cat: { name: 'A live cat', size: 1, creature: true },
};
const RECIPIENTS = {
  local: 'Within 1 mile (same district)',
  city: 'Same city, beyond 1 mile',
  remote: 'Another city with a tower',
  unknown: 'Unknown signature',
};
const INTYPES = { call: 'A call', parcel: 'A parcel', reply: 'A tower reply (lookup answer)', lookup: 'A lookup request (for towers)' };
const INTO = { me: 'This holder\'s ID', other: 'Someone else\'s ID' };
const TARGETS = { zero: 'Unconscious at 0 HP', awake: 'Conscious, wounded', dead: 'Dead' };
const SIZE_NAMES = ['letter', 'small parcel (≤5 lb)', 'crate (≤50 lb)'];
function defaultCtx() { return { bonded: true, recipient: 'local', item: 'letter', target: 'zero', recipientName: 'Saahan', inType: 'call', inTo: 'me', inFrom: 'Saahan' }; }

// ---------------------------------------------------------------- component catalog
const P = (label, type, def, opts, extra) => Object.assign({ label, type, def, opts }, extra || {});
const CAP_SIZES = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 20];
const capOpts = CAP_SIZES.map(c => { const lv = COST.indexOf(c); return [c, `${c} SP · ${c * MANA_PER_SP} mana${lv >= 0 ? ` (${lv === 0 ? 'cantrip' : ORD[lv] + '-level'})` : ''}`]; });
const coreEl = [['none', 'Plain core (no element)'], ['life', 'White slime core (life)'], ['lightning', 'Lightning core shard'], ['fire', 'Ember core (fire)'],
  ['cold', 'Frost core (cold)'], ['thunder', 'Storm core (thunder)'], ['acid', 'Ooze core (acid)'], ['poison', 'Venom core (poison)'], ['radiant', 'Sun core (radiant)'], ['necrotic', 'Grave core (necrotic)']];

// which pins accept logic signals (true = every pin)
// every input pin takes one wire, except on logic parts, whose gate inputs may gather several lines
function singlePin(c) { return !!(c && COMP[c.type] && COMP[c.type].cat !== 'Logic'); }
const LOGIC_PINS = { and: true, or: true, xor: true, nand: true, nor: true, not: true, enable: true, diode: true, merger: true, finger: true, switch: true, sigswitch: true, relay: ['on', 'off'], latch: ['release'], modout: true, tlock: ['target'], database: ['lookup', 'learn'], encoder: ['id', 'to'], idrune: ['set', 'reset'], delay: true, counter: true, sequencer: true, smarttrig: true };
const CHARGE_RULES = [['all', 'Every charge that reaches it'], ['exact', 'Exactly the set number'], ['upto', 'Up to the set number (wielder chooses)']];
const STATS = [['str', 'Strength', true], ['dex', 'Dexterity', true], ['con', 'Constitution', true], ['int', 'Intelligence', false], ['wis', 'Wisdom', false], ['cha', 'Charisma', false]];
const STAT_NAME = Object.fromEntries(STATS.map(([k, n]) => [k, n])), STAT_PHYS = Object.fromEntries(STATS.map(([k, , ph]) => [k, ph]));
const PHIAL_SCORES = [14, 16, 18, 20, 22, 24, 26, 28];
const PHIAL_GP = { 14: 25000, 16: 50000, 18: 100000, 20: 200000, 22: 400000, 24: 800000, 26: 1600000, 28: 3200000 };
const PHIAL_DRAW = { 14: 0.05, 16: 0.075, 18: 0.1, 20: 0.15, 22: 0.2, 24: 0.3, 26: 0.4, 28: 0.5 };
const fr3 = x => x === Infinity ? 'unlimited' : x < 1 ? String(+(+x).toFixed(3)) : fmt(x);
const fmtGp = n => Number(n).toLocaleString('en-US');
const CATS = ['Power', 'Flow', 'Logic', 'Spell', 'Modifier', 'Sensor', 'Network', 'Emitter', 'Cooling', 'Dragon', 'Module'];
const CAT_COLOR = { Sensor: '#4fb39a', Cooling: '#69b7ff', Dragon: '#e0613a', Module: '#b07cc6', Power: '#d9a441', Flow: '#8fa3b0', Logic: '#4a4a52', Spell: '#7b5bd6', Modifier: '#3e8e7e', Network: '#3a7bc8', Emitter: '#c8553a' };

const COMP = {
  // ---- power
  intake: { cat: 'Power', name: 'Ambient Crystal', tag: 'CRYSTAL', ins: [], outs: ['out'], gp: 5,
    params: { rate: P('Mana drawn in per second', 'select', 0.25, CRYSTALS) } },
  proto: { cat: 'Power', name: 'Prototype Crystal', tag: 'TEST-X', ins: [], outs: ['out'], gp: 0,
    params: { rate: P('Mana per second (any amount)', 'number', 120, null, { min: 0, max: 100000, step: 1 }) } },
  battery: { cat: 'Power', name: 'Mana Cell', tag: 'MANA', ins: ['in', 'cool'], outs: ['out'], gp: 20,
    params: { cap: P('Holds (spell points)', 'select', 10, [[3, '3 SP · 180 mana'], [6, '6 SP · 360 mana'], [10, '10 SP · 600 mana'], [20, '20 SP · 1,200 mana'], [50, '50 SP · 3,000 mana'], [100, '100 SP · 6,000 mana']]),
      flow: P('Feeds out up to (mana/s)', 'select', 30, [[5, '5 mana/s'], [10, '10 mana/s'], [30, '30 mana/s'], [60, '60 mana/s'], [120, '120 mana/s'], [200, '200 mana/s'], [500, '500 mana/s']]) } },
  core: { cat: 'Power', name: 'Monster Core', tag: 'CORE', ins: [], outs: ['out'], gp: 25,
    params: { cr: P('From a creature of CR', 'select', 11, Array.from({ length: 25 }, (_, i) => i + 6).map(n => [n, `CR ${n}`])), size: P('Creature size', 'select', 'Medium', CORE_SIZES.map(z => [z, z])),
      quality: P('Harvest quality', 'select', 'common', CORE_Q.map(([k, n]) => [k, n])),
      pulse: P('SP released per use', 'number', 2, null, { min: 1, max: 13 }), el: P('Core type', 'select', 'none', coreEl) } },
  wielder: { cat: 'Power', name: 'Manual Intake', tag: 'MANUAL', ins: [], outs: ['out'], gp: 10,
    params: { spend: P('Spell points put in per use', 'number', 2, null, { min: 0.5, max: 13, step: 0.5 }) } },
  grid: { cat: 'Power', name: 'Grid Tap', tag: 'GRID', ins: [], outs: ['out'], gp: 150,
    params: {} },
  slot: { cat: 'Power', name: 'Charge Slot (legacy)', tag: 'SLOT', ins: ['in', 'cool'], outs: ['out'], gp: 40,
    params: { size: P('SP per charge', 'select', 2, capOpts), max: P('Maximum charges', 'number', 3, null, { min: 1, max: 10 }),
      decay: P('Empties if no new charge for', 'select', 'none', [['none', 'Never (only on a rest)'], ['60', '1 minute'], ['600', '10 minutes']]),
    }, hidden: true },
  ccell: { cat: 'Power', name: 'Charge Cell', tag: 'CHARGE', ins: ['in', 'cool'], outs: ['out', 'overflow', 'full'], gp: 15,
    params: { size: P('SP per charge', 'select', 1, capOpts), decay: P('Empties if unused for', 'select', 'none', [['none', 'Never (only on a rest)'], ['60', '1 minute'], ['600', '10 minutes']]) } },
  cap: { cat: 'Power', name: 'Mana Capacitor', tag: 'CAP', ins: ['in', 'cool'], outs: ['out'], gp: 8,
    params: { size: P('Capacity', 'select', 2, capOpts) } },
  // ---- flow
  splitter: { cat: 'Flow', name: 'Splitter', tag: 'SPLIT', ins: ['in'], outs: ['a', 'b'], gp: 2,
    params: { ratio: P('Share sent to A', 'select', 50, [[50, '50 / 50'], [67, '2/3 to A'], [75, '3/4 to A'], [80, '4/5 to A'], [90, '9/10 to A'], [25, '1/4 to A'], [20, '1/5 to A'], [10, '1/10 to A']]) } },
  merger: { cat: 'Flow', name: 'Merge Node', tag: 'MERGE', ins: ['a', 'b'], outs: ['out'], gp: 2, params: {} },
  diode: { cat: 'Flow', name: 'Diode', tag: 'DIODE', ins: ['in'], outs: ['out'], gp: 1, params: {} },
  regulator: { cat: 'Flow', name: 'Regulator', tag: 'REG', ins: ['in'], outs: ['out'], gp: 6,
    params: { max: P('Highest spell level allowed', 'select', 1, ORD.map((o, i) => [i, i === 0 ? 'cantrip / base tier' : o + ' level'])) } },
  resistor: { cat: 'Flow', name: 'Dampener', tag: 'DAMP', ins: ['in'], outs: ['out'], gp: 1,
    params: { drop: P('SP burned off', 'number', 1, null, { min: 1, max: 10 }) } },
  fuse: { cat: 'Flow', name: 'Fuse', tag: 'FUSE', ins: ['in'], outs: ['out'], gp: 1,
    params: { rating: P('Blows above (SP)', 'number', 6, null, { min: 1, max: 30 }) } },
  bleed: { cat: 'Flow', name: 'Bleed Ground', tag: 'GND', ins: ['in'], outs: ['out'], gp: 3, params: {} },
  smartsplit: { cat: 'Flow', name: 'Smart Splitter', tag: 'S-SPLIT', ins: ['in', 'cool'], outs: ['a', 'b'], gp: 25,
    params: { mode: P('Shares the mana', 'select', 'need', [['need', 'By what each branch needs'], ['a', 'a first, the rest to b']]) } },
  breaker: { cat: 'Flow', name: 'Smart Breaker', tag: 'BRKR', ins: ['in'], outs: ['out'], gp: 15,
    params: { pulse: P('Trips on a pulse over (SP)', 'number', 6, null, { min: 1, max: 30 }), line: P('Trips on a line over', 'select', 30, [[5, '5 mana/s'], [10, '10 mana/s'], [30, '30 mana/s'], [60, '60 mana/s'], [120, '120 mana/s'], [200, '200 mana/s']]),
      reset: P('Resets after', 'select', 6, [[6, '1 round (6 s)'], [60, '1 minute']]) } },
  // ---- logic
  switch: { cat: 'Logic', name: 'Trigger Rune', tag: 'TRIG', ins: ['in'], outs: ['out'], gp: 2,
    params: { label: P('Function name', 'text', 'Activate'), trigger: P('Activation', 'select', 'action', [['action', 'Action'], ['bonus', 'Bonus action'], ['reaction', 'Reaction'], ['command', 'Command word (action)'], ['thought', 'A thought (no action)'], ['onhit', 'When you hit with an unarmed strike'], ['kinetic', 'Kinetic: each unarmed hit']]),
      limit: P('Lets through per activation', 'select', 'all', [['all', 'Everything behind it'], [1, '1 SP'], [2, '2 SP'], [3, '3 SP'], [5, '5 SP']]) } },
  sigswitch: { cat: 'Logic', name: 'Signal Switch', tag: 'SIG-SW', ins: [], outs: ['out'], gp: 4, params: { label: P('Name', 'text', 'Ability') } },
  smarttrig: { cat: 'Logic', name: 'Smart Trigger', tag: 'S-TRIG', ins: ['in'], outs: ['out'], gp: 12, params: {} },
  heatsensor: { cat: 'Logic', name: 'Heat Sensor', tag: 'HEAT', ins: ['probe'], outs: ['hot'], gp: 20,
    params: { at: P('Signals at', 'select', 120, [[30, '30 heat'], [60, '60 heat'], [90, '90 heat'], [120, '120 heat'], [150, '150 heat (close to cracking)']]) } },
  delay: { cat: 'Logic', name: 'Delay', tag: 'DELAY', ins: ['in'], outs: ['out'], gp: 10,
    params: { wait: P('Holds it for', 'select', 6, [[6, '1 round (6 s)'], [12, '2 rounds (12 s)'], [18, '3 rounds (18 s)'], [30, '5 rounds (30 s)'], [60, '1 minute']]) } },
  counter: { cat: 'Logic', name: 'Counter', tag: 'COUNT', ins: ['in', 'reset'], outs: ['out'], gp: 12,
    params: { every: P('Lets through every', 'select', 2, [[2, '2nd activation'], [3, '3rd activation'], [4, '4th activation'], [5, '5th activation'], [6, '6th activation']]) } },
  sequencer: { cat: 'Logic', name: 'Sequencer', tag: 'SEQ', ins: ['in', 'reset'], outs: ['a', 'b', 'c', 'd'], gp: 15,
    params: { steps: P('Steps', 'number', 3, null, { min: 2, max: 4 }) } },
  finger: { cat: 'Logic', name: 'Finger Rune', tag: 'FINGER', ins: [], outs: ['out'], gp: 3, params: { label: P('Name', 'text', 'A') } },
  enable: { cat: 'Logic', name: 'Enable Gate', tag: 'EN', ins: ['in', 'en'], outs: ['out'], gp: 4, params: {} },
  relay: { cat: 'Logic', name: 'Switch Relay', tag: 'RELAY', ins: ['on', 'in', 'off'], outs: ['out'], gp: 25, params: {} },
  clock: { cat: 'Logic', name: 'Cast Clock', tag: 'CLOCK', ins: ['in'], outs: ['out'], gp: 30,
    params: { interval: P('Recast every', 'select', 6, [[1, '1 second'], [6, '6 seconds (each round)'], [60, '1 minute'], [600, '10 minutes'], [3600, '1 hour'], [28800, '8 hours']]),
      draw: P('SP per cast', 'select', 'auto', [['auto', 'Whatever the spell after it costs'], [0.5, '0.5 SP'], [1, '1 SP'], [2, '2 SP'], [3, '3 SP'], [5, '5 SP'], [6, '6 SP'], [7, '7 SP']]) } },
  fault: { cat: 'Logic', name: 'Fault Sensor', tag: 'FAULT', ins: ['in'], outs: ['out'], gp: 60, params: {} },
  latch: { cat: 'Logic', name: 'Concentration Core', tag: 'C-CORE', ins: ['set', 'power', 'release'], outs: ['out'], gp: 120,
    params: { mode: P('Running cost', 'select', 'auto', [['auto', 'Auto: spell cost × outputs'], ['manual', 'Manual']]), upkeep: P('Manual running cost (mana/s)', 'number', 10, null, { min: 0, max: 100000, step: 1 }) } },
  and: { cat: 'Logic', name: 'AND Gate', tag: 'AND', ins: ['a', 'b'], outs: ['out'], gp: 4, params: {} },
  or: { cat: 'Logic', name: 'OR Gate', tag: 'OR', ins: ['a', 'b'], outs: ['out'], gp: 4, params: {} },
  xor: { cat: 'Logic', name: 'XOR Gate', tag: 'XOR', ins: ['a', 'b'], outs: ['out'], gp: 5, params: {} },
  nand: { cat: 'Logic', name: 'NAND Gate', tag: 'NAND', ins: ['a', 'b', 'in'], outs: ['out'], gp: 5, params: {} },
  nor: { cat: 'Logic', name: 'NOR Gate', tag: 'NOR', ins: ['a', 'b', 'in'], outs: ['out'], gp: 5, params: {} },
  not: { cat: 'Logic', name: 'Inhibitor', tag: 'NOT', ins: ['in', 'ctrl'], outs: ['out'], gp: 4, params: {} },
  lock: { cat: 'Logic', name: 'Signature Lock', tag: 'SIGLOCK', ins: ['in'], outs: ['out'], gp: 15, params: {} },
  // ---- spell
  matrix: { cat: 'Spell', name: 'Spell Matrix', tag: 'MATRIX', ins: ['in'], outs: ['out'], gp: 30,
    params: { spell: P('Engraved spell', 'select', 'magicmissile', SPELL_ORDER.filter(k => SPELLS[k].lvl > 0).map(k => [k, `${SPELLS[k].name} (${ORD[SPELLS[k].lvl]})`])) } },
  cmatrix: { cat: 'Spell', name: 'Cantrip Matrix', tag: 'CANTRIP', ins: ['in'], outs: ['out'], gp: 30,
    params: { spell: P('Engraved cantrip', 'select', 'firebolt', SPELL_ORDER.filter(k => !SPELLS[k].lvl).map(k => [k, SPELLS[k].name])),
      ctier: P('Cantrip pattern', 'select', '0', CANTRIP_PATTERNS.map((n, i) => [String(i), n])) } },
  attuner: { cat: 'Spell', name: 'Core Socket', tag: 'SOCKET', ins: ['in'], outs: ['out'], gp: 12,
    params: { el: P('Socketed core', 'select', 'lightning', coreEl.slice(1)) } },
  resus: { cat: 'Spell', name: 'Resuscitation Rune', tag: 'RESUS', ins: ['in'], outs: ['out'], gp: 20, params: {} },
  discharge: { cat: 'Dragon', name: 'Discharge Rune', tag: 'DIS-RUNE', ins: ['in'], outs: ['out'], gp: 60, params: {} },
  frostrune: { cat: 'Dragon', name: 'Frost Rune', tag: 'FROST', ins: ['in'], outs: ['out'], gp: 60, params: {} },
  flamerune: { cat: 'Dragon', name: 'Flame Rune', tag: 'FLAME', ins: ['in'], outs: ['out'], gp: 60, params: {} },
  phial: { cat: 'Spell', name: 'Phial', tag: 'PHIAL', ins: ['in'], outs: ['out'], gp: 25000,
    params: { stat: P('Ability', 'select', 'str', STATS.map(([k, n]) => [k, n])), score: P('Sets the score to', 'select', 14, PHIAL_SCORES.map(v => [v, `${v} · ${fmtGp(PHIAL_GP[v])} gp · ${PHIAL_DRAW[v]} mana/s`])) } },
  warmsup: { cat: 'Spell', name: 'Warming Support', tag: 'WARM', ins: ['in'], outs: [], gp: 150, params: {} },
  coolsup: { cat: 'Spell', name: 'Cooling Support', tag: 'CHILL', ins: ['in'], outs: [], gp: 150, params: {} },
  drune: { cat: 'Spell', name: 'Damage Rune', tag: 'DMG', ins: ['in'], outs: ['out'], gp: 40,
    params: { dtype: P('Damage type', 'select', 'fire', [['fire', 'Fire'], ['cold', 'Cold (ice)'], ['lightning', 'Lightning'], ['acid', 'Acid'], ['poison', 'Poison'], ['necrotic', 'Necrotic'], ['radiant', 'Radiant'], ['psychic', 'Psychic'], ['force', 'Force'], ['bludgeoning', 'Bludgeoning'], ['piercing', 'Piercing'], ['slashing', 'Slashing']]) } },
  tlock: { cat: 'Spell', name: 'Target Lock', tag: 'T-LOCK', ins: ['in', 'target'], outs: ['out'], gp: 30, params: {} },
  psensor: { cat: 'Sensor', name: 'Pulse Sensor', tag: 'PULSE', ins: ['in', 'cool', 'spell'], outs: ['found'], gp: 50,
    params: { range: P('Range (line of sight)', 'select', 60, [[30, '30 ft'], [60, '60 ft'], [120, '120 ft']]) } },
  csensor: { cat: 'Sensor', name: 'Calibrated Sensor', tag: 'CALIB', ins: ['in', 'cool', 'spell'], outs: ['found'], gp: 50,
    params: { mat: P('Calibrated to', 'select', 'MAT-IRON', [['MAT-IRON', 'Iron']]), through: P('Searches through', 'select', 'none', [['none', 'Nothing (line of sight)'], ['liquid', 'Liquids'], ['gas', 'Gases'], ['solid', 'Solids'], ['liquid+solid', 'Liquids and solids'], ['all', 'Solids, liquids and gases']]),
      range: P('Range', 'select', 30, SENSE_RANGES) } },
  ssensor: { cat: 'Sensor', name: 'Sensitive Sensor', tag: 'SENSE', ins: ['in', 'cool', 'spell'], outs: ['found'], gp: 120,
    params: { mat: P('Looks for creatures carrying', 'select', 'MAT-IRON', [['MAT-IRON', 'Iron']]), range: P('Range', 'select', 30, [[30, '30 ft'], [60, '60 ft']]) } },
  concussion: { cat: 'Spell', name: 'Concussion Rune', tag: 'CONCUSS', ins: ['in'], outs: ['out'], gp: 80, params: {} },
  organ: { cat: 'Dragon', name: 'Discharge System', tag: 'DIS-SYS', ins: ['in', 'cool'], outs: ['out'], gp: 300,
    params: { quality: P('Harvest quality', 'select', 'normal', QUALITY) } },
  venting: { cat: 'Dragon', name: 'Venting System', tag: 'VENT-SYS', ins: ['in', 'cool'], outs: ['out'], gp: 300,
    params: { quality: P('Harvest quality', 'select', 'normal', QUALITY) } },
  ignition: { cat: 'Dragon', name: 'Ignition System', tag: 'IGN-SYS', ins: ['in', 'cool'], outs: ['out'], gp: 300,
    params: { quality: P('Harvest quality', 'select', 'normal', QUALITY) } },
  cooler: { cat: 'Cooling', name: 'Active Cooler', tag: 'COOL', ins: ['in'], outs: ['cool'], gp: 40,
    params: { size: P('Removes up to', 'select', '1', COOLER_SIZES.map(v => [String(v), v + ' heat/s'])) } },
  cryolock: { cat: 'Cooling', name: 'Cryo Lock', tag: 'CRYO', ins: ['in'], outs: ['lock'], gp: 60, params: {} },
  cjunction: { cat: 'Cooling', name: 'Cooling Junction', tag: 'C-JCT', ins: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'], outs: ['out'], gp: 30,
    params: { ins: P('Cooler inputs', 'number', 1, null, { min: 1, max: 6 }) } },
  // ---- modifiers
  touch: { cat: 'Modifier', name: 'Touch Limiter', tag: 'TOUCH', ins: ['in'], outs: ['out'], gp: 4, params: {}, adj: -1 },
  object: { cat: 'Modifier', name: 'Object Targeter', tag: 'OBJ', ins: ['in'], outs: ['out'], gp: 6, adj: -1,
    params: { size: P('Largest object', 'select', 1, [[0, 'Letter'], [1, 'Small parcel (≤5 lb)'], [2, 'Crate (≤50 lb)']]) } },
  rider: { cat: 'Modifier', name: 'Signal Rider', tag: 'RIDER', ins: ['in'], outs: ['out'], gp: 20, params: {} },
  coil: { cat: 'Modifier', name: 'Sustain Coil', tag: 'COIL', ins: ['in'], outs: ['out'], gp: 8,
    params: { extend: P('Keep it going for', 'select', '600', [['60', '1 minute'], ['600', '10 minutes'], ['3600', '1 hour'], ['28800', '8 hours'], ['86400', '24 hours']]) } },
  lens: { cat: 'Modifier', name: 'Focus Lens', tag: 'LENS', ins: ['in'], outs: ['out'], gp: 40,
    params: { tier: P('Lens grade', 'select', 1, [[1, '+1 (cut quartz)'], [2, '+2 (clear crystal)'], [3, '+3 (flawless gem)']]) } },
  contraband: { cat: 'Modifier', name: 'Contraband Ward', tag: 'CONTRA', ins: ['in'], outs: ['out'], gp: 15, params: {}, draw: 1 },
  sieve: { cat: 'Modifier', name: 'Arcane Sieve', tag: 'SIEVE', ins: ['in'], outs: ['out'], gp: 15, params: {}, draw: 1 },
  // ---- network & data
  idrune: { cat: 'Network', name: 'Identity Rune', tag: 'ID', ins: ['in', 'set', 'reset'], outs: ['data', 'blank'], gp: 10,
    params: { kind: P('Identity of', 'select', 'person', [['person', 'A person (ID from their magical signature)'], ['device', 'This implement (ID from a unique serial)']]),
      name: P('Name', 'text', 'Adventurer'), race: P('Race', 'text', 'Human', null, { showIf: ['kind', ['person']] }), age: P('Age', 'text', '24', null, { showIf: ['kind', ['person']] }),
      sig: P('Magical signature', 'text', 'green ember, low hum', null, { showIf: ['kind', ['person']] }),
      serial: P('Serial', 'text', '', null, { showIf: ['kind', ['device']] }) } },
  encoder: { cat: 'Network', name: 'Packet Encoder', tag: 'ENC', ins: ['in', 'id', 'to'], outs: ['out'], gp: 12, params: {}, draw: 1 },
  router: { cat: 'Network', name: 'Fallback Router', tag: 'ROUTE', ins: ['in'], outs: ['local', 'fallback'], gp: 10, params: {} },
  database: { cat: 'Network', name: 'Database', tag: 'DB', ins: ['in', 'lookup', 'learn'], outs: ['picked', 'known', 'unknown'], gp: 20,
    params: { kind: P('Holds', 'select', 'contacts', [['contacts', 'Contacts (transponder IDs)'], ['materials', 'Materials'], ['other', 'Other records']]), source: P('Entries from', 'select', 'own', [['own', 'Its own entries'], ['materials', 'The whole Materials menu (master database)']], { showIf: ['kind', ['materials']] }), entries: P('Entries', 'list', [], { showIf: ['source', ['own']] }) } },
  pktprobe: { cat: 'Network', name: 'Packet Probe', tag: 'PROBE', ins: ['in'], outs: ['out'], gp: 5, params: {} },
  pktfilter: { cat: 'Network', name: 'Packet Filter', tag: 'FILTER', ins: ['in'], outs: ['pass', 'other'], gp: 12,
    params: { field: P('Checks', 'select', 'from', [['from', 'Who it is from'], ['to', 'Who it is to'], ['type', 'Type (call, parcel or package)'], ['material', 'Material found (name or ID)'], ['state', 'State (solid, liquid, gas)'], ['kind', 'Object or creature'], ['size', 'Size'], ['sight', 'Found by sight (yes/no)'], ['spell', 'Found by spell (yes/no)']]), value: P('Passes when it is', 'text', 'Saahan') } },
  pktsource: { cat: 'Network', name: 'Packet Source', tag: 'TEST-PKT', ins: [], outs: ['out'], gp: 0,
    params: { type: P('Packet', 'select', 'call', [['call', 'Incoming call'], ['parcel', 'Incoming parcel']]), from: P('From', 'text', 'Saahan'), to: P('Addressed to', 'select', 'me', [['me', 'This implement'], ['other', 'Someone else']]) } },
  scanner: { cat: 'Network', name: 'Signature Scanner', tag: 'SCAN', ins: ['in'], outs: ['out'], gp: 40, params: {}, draw: 2 },
  receiver: { cat: 'Network', name: 'Wave Receiver', tag: 'RECV', ins: ['in'], outs: ['out'], gp: 20, params: {} },
  sigmatch: { cat: 'Network', name: 'Signature Match', tag: 'MATCH', ins: ['in', 'id'], outs: ['match', 'other'], gp: 15,
    params: { check: P('Compares the ID with', 'select', 'to', [['to', 'who the wave is addressed to'], ['from', 'who sent the wave']]) } },
  sorter: { cat: 'Network', name: 'Payload Sorter', tag: 'SORT', ins: ['in'], outs: ['call', 'parcel'], gp: 6, params: {} },
  modin: { cat: 'Module', name: 'Module Input', tag: 'M-IN', ins: [], outs: ['out'], gp: 0,
    params: { pin: P('Brings in', 'select', 'in', [['in', 'Power from the chip\'s in pin'], ['link', 'The signal on the chip\'s link pin'], ['port', 'A named port (power or signal)']]), name: P('Port name', 'text', 'power', null, { showIf: ['pin', ['port']] }), kind: P('Port carries', 'select', 'power', [['power', 'Power (mana or charges)'], ['signal', 'A logic signal']], { showIf: ['pin', ['port']] }), test: P('Standalone test supply (mana/s)', 'number', 100, null, { min: 0, max: 100000 }) } },
  modout: { cat: 'Module', name: 'Module Output', tag: 'M-OUT', ins: ['in'], outs: [], gp: 0, params: { name: P('Port name (blank: the chip\'s out pin)', 'text', '') } },
  module: { cat: 'Module', name: 'Module Chip', tag: 'MODULE', ins: ['in', 'link'], outs: ['out'], gp: 50,
    params: { board: P('Runs board', 'board', ''), label: P('Label (names its controls on the Test bench)', 'text', '') } },
  // ---- emitters
  arrival: { cat: 'Emitter', name: 'Arrival Pad', tag: 'PAD', ins: ['in'], outs: [], gp: 15, params: {}, emitter: true },
  focus: { cat: 'Emitter', name: 'Focus Tip', tag: 'TIP', ins: ['in'], outs: [], gp: 5, params: {}, emitter: true },
  barrel: { cat: 'Emitter', name: 'Straight Barrel', tag: 'BARREL', ins: ['in'], outs: [], gp: 60, emitter: true,
    params: { range: P('Range', 'select', 60, [[30, '30/90 ft'], [60, '60/120 ft'], [120, '120/240 ft']]) } },
  blast: { cat: 'Emitter', name: 'Wide Bore', tag: 'BORE', ins: ['in'], outs: [], gp: 60, emitter: true,
    params: { size: P('Cone length', 'select', 15, [[15, '15 ft cone'], [30, '30 ft cone'], [60, '60 ft cone']]) } },
  ring: { cat: 'Emitter', name: 'Circular Emitter', tag: 'CIRCLE', ins: ['in'], outs: [], gp: 80, emitter: true,
    params: { radius: P('Radius', 'select', 10, [[10, '10 ft radius'], [20, '20 ft radius'], [30, '30 ft radius']]) } },
  line: { cat: 'Emitter', name: 'Long Bore', tag: 'LINE', ins: ['in'], outs: [], gp: 70, emitter: true,
    params: { length: P('Line length', 'select', 60, [[30, '30 ft line'], [60, '60 ft line'], [100, '100 ft line']]) } },
  cube: { cat: 'Emitter', name: 'Wave Emitter', tag: 'CUBE', ins: ['in'], outs: [], gp: 70, emitter: true,
    params: { size: P('Wave size', 'select', 15, [[10, '10 ft cube'], [15, '15 ft cube'], [30, '30 ft cube']]) } },
  contact: { cat: 'Emitter', name: 'Contact Plate', tag: 'PLATE', ins: ['in'], outs: [], gp: 5, params: {}, emitter: true },
  vent: { cat: 'Emitter', name: 'Thrust Vent', tag: 'THRUST', ins: ['in'], outs: [], gp: 90, params: {}, emitter: true },
  shock: { cat: 'Emitter', name: 'Shock Plates', tag: 'SHOCK', ins: ['in'], outs: [], gp: 8, params: {}, emitter: true, hidden: true },
  knuckle: { cat: 'Emitter', name: 'Knuckle Plates', tag: 'KNUCK', ins: ['in'], outs: [], gp: 60, params: {}, emitter: true, hidden: true },
  inner: { cat: 'Emitter', name: 'Inner Emitter', tag: 'INNER', ins: ['in'], outs: [], gp: 20, emitter: true,
    params: { target: P('Applies to', 'select', 'implement', [['implement', 'The implement itself'], ['pilot', 'The wielder or pilot']]), repairs: P('Hit points restored per cast', 'number', 0, null, { min: 0, max: 100 }),
      energy: P('Energy type (for Protection from Energy)', 'select', 'fire', [['fire', 'Fire'], ['cold', 'Cold'], ['lightning', 'Lightning'], ['acid', 'Acid'], ['thunder', 'Thunder']]) } },
  actuator: { cat: 'Emitter', name: 'Actuator', tag: 'ACT', ins: ['in'], outs: [], gp: 400, emitter: true,
    params: { limb: P('Drives', 'select', 'arms', [['arms', 'Arms (lifting, striking)'], ['legs', 'Legs (walking, carrying)'], ['spine', 'Spine and torso (balance)'], ['hands', 'Hands (grip)']]) } },
  ward: { cat: 'Emitter', name: 'Plate Ward', tag: 'WARD', ins: ['in'], outs: [], gp: 300, emitter: true, hidden: true,
    params: { section: P('Plating', 'select', 'whole', [['whole', 'The whole suit'], ['chest', 'Chest plates'], ['back', 'Back plates'], ['arms', 'Arm plates'], ['legs', 'Leg plates']]),
      energy: P('Energy type (Protection from Energy)', 'select', 'fire', [['fire', 'Fire'], ['cold', 'Cold'], ['lightning', 'Lightning'], ['acid', 'Acid'], ['thunder', 'Thunder']]) } },
  smallact: { cat: 'Emitter', name: 'Small Actuator', tag: 'S-ACT', ins: ['in'], outs: [], gp: 60, emitter: true,
    params: { part: P('Drives', 'select', 'fingers', [['fingers', 'Fingers'], ['visor', 'Visor and face plate'], ['vents', 'Vents and shutters'], ['latches', 'Latches and clasps']]) } },
  gripframe: { cat: 'Emitter', name: 'Exoskeleton Frame', tag: 'EXO', ins: ['in'], outs: [], gp: 600, emitter: true, params: {} },
  display: { cat: 'Emitter', name: 'Display Crystal', tag: 'DISPLAY', ins: ['in'], outs: [], gp: 6, params: {}, emitter: true },
  antenna: { cat: 'Emitter', name: 'Wave Antenna', tag: 'ANTENNA', ins: ['in', 'id'], outs: [], gp: 25, params: {}, emitter: true, draw: 1 },
  uplink: { cat: 'Emitter', name: 'Tower Uplink', tag: 'UPLINK', ins: ['in'], outs: [], gp: 15, params: {}, emitter: true, draw: 1 },
  mast: { cat: 'Emitter', name: 'Relay Mast', tag: 'MAST', ins: ['in'], outs: [], gp: 400, emitter: true, draw: 4,
    params: { reach: P('Broadcast reach', 'select', 'city', [['city', 'Whole city (~10 miles)'], ['district', 'District (~3 miles)']]),
      link: P('Linked to other towers', 'select', 'yes', [['yes', 'Yes, joined to the tower network'], ['no', 'No, stand-alone']]) } },
};
// Component text: a one-line summary (hover preview), the full description (Part tab) and what each pin does.
// Kept separate from the logic so the wording can be edited in one place.
const INFO = {
  intake: {
    short: "Draws a steady trickle of mana from the air.",
    desc: "Draws mana out of the air at a steady rate that never stops. Only one crystal works in an implement, and crystals do not work inside a module. The common 0.25 mana/s chip crystal is cheap; every grade above it is rare and expensive, so most implements use a crystal only to top up storage between uses. Whatever it makes has to go somewhere (storage, a Bleed Ground or a running part), or it builds up as heat.",
    pins: {"out": "A steady line of mana at the crystal's rate."},
  },
  proto: {
    short: "A design-only crystal with any output you set.",
    desc: "A stand-in crystal for drafting designs: it makes exactly the mana per second you set and costs nothing. It does not exist as a real part, so swap it for a real power source before the design is finished.",
    pins: {"out": "A steady line of mana at the rate you set."},
  },
  battery: {
    short: "Banks mana slowly and releases it quickly.",
    desc: "Stores mana as spell points and feeds it back out as fast as the parts after it can take it, up to its output limit. It lets a slow source, such as a crystal, refill a capacitor in seconds. Storage this size is rare and expensive. Mana that arrives while it is full turns to heat. Attuned mana from a dragon system is unstable in a Mana Cell: half of what comes in turns to heat, and what it holds drains away at 1 mana/s as heat. A Cryo Lock cannot hold it.",
    pins: {"in": "Mana to store.", "cool": "Joins a cooling line, from an Active Cooler or Cooling Junction.", "out": "Stored mana, released on demand up to the output limit."},
  },
  core: {
    short: "A monster core used as a one-use battery.",
    desc: "A core harvested from a monster, used as a one-use battery. It holds (CR − 5) spell points times its harvest quality, releases a set amount each time the circuit fires, and never recharges. Its price follows the DnD Codex: it depends on the creature's CR and size and the harvest quality. A core's element is carried into whatever it powers.",
    pins: {"out": "One release of the set size each time the circuit fires."},
  },
  wielder: {
    short: "The wielder pours in their own spell points.",
    desc: "Lets the wielder power the implement with their own spell points, delivered all at once at the moment of use. Uses are unlimited, but each costs the wielder the set amount; 0.5 SP counts as a free, cantrip-level cost.",
    pins: {"out": "One pulse of the set size each time it is used."},
  },
  grid: {
    short: "Connects to a city mana line for unlimited supply.",
    desc: "Taps a city mana line for an effectively unlimited supply. It suits fixed installations such as towers rather than carried implements. Parts that multiply mana cannot be fed straight from it.",
    pins: {"out": "An unlimited steady line of mana."},
  },
  slot: {
    short: "Legacy multi-charge store; use stacked Charge Cells instead.",
    desc: "A legacy part kept so older designs still open. It stores several charges and releases them all at once. For new designs, chain Charge Cells through their overflow pins and use logic to choose which charges to release.",
    pins: {"in": "Pulses, each adding one charge.", "cool": "Connects to an Active Cooler or Cooling Junction.", "out": "All stored charges."},
  },
  ccell: {
    short: "Stores one charge; chain them to build a charge bank.",
    desc: "Stores a single charge of a fixed size. Cells chained overflow-to-in fill one after another, so a row of them works as a charge bank. If one activation fills several cells at once, each takes 25 heat for every cell past the first. A cell holding attuned mana leaks it a minute after filling unless a Cryo Lock holds it. It empties on a short rest, or sooner if a decay time is set.",
    pins: {"in": "A pulse to store as a charge.", "cool": "Joins a cooling line, from an Active Cooler, Cooling Junction or Cryo Lock.", "out": "The stored charge, whenever something after it fires; put an Enable Gate after it to choose when.", "overflow": "Pulses that arrive while it is already full, to fill the next cell.", "full": "A logic signal while it holds a charge."},
  },
  cap: {
    short: "Fills up, then releases everything in one pulse.",
    desc: "A small, fast buffer that fills with mana and releases all of it as one pulse when the circuit fires. A bigger capacitor gives a bigger pulse, and so a higher-level spell, but takes longer to refill. Mana that arrives while it is full turns to heat.",
    pins: {"in": "Mana to fill it.", "cool": "Joins a cooling line, from an Active Cooler or Cooling Junction.", "out": "Its whole contents as one pulse."},
  },
  splitter: {
    short: "Divides one line into two at a set ratio.",
    desc: "Divides one line into two at a set ratio. A plain wire fork always divides evenly, so use a Splitter when the branches need different shares.",
    pins: {"in": "The line to divide.", "a": "The share set by the ratio.", "b": "The rest."},
  },
  merger: {
    short: "Joins two lines into one.",
    desc: "Joins two lines into one. If two live pulses meet without a Diode on each branch, a quarter of the mana is lost to backflow.",
    pins: {"a": "The first line.", "b": "The second line.", "out": "The two lines combined."},
  },
  diode: {
    short: "Lets mana flow in one direction only.",
    desc: "Lets mana flow one way only. Put one on each branch before a Merge Node or gate to stop backflow.",
    pins: {"in": "Incoming mana.", "out": "The same mana, which cannot flow back."},
  },
  regulator: {
    short: "Limits how high a spell can be upcast.",
    desc: "Caps how high a spell can be upcast. Mana above that level is left over, so pair it with a Bleed Ground.",
    pins: {"in": "Incoming mana.", "out": "Mana up to the set spell level."},
  },
  resistor: {
    short: "Burns off a fixed amount of mana as heat.",
    desc: "Burns a fixed amount of mana off each pulse as heat, trimming a pulse down to the size the next part needs.",
    pins: {"in": "Incoming mana.", "out": "The pulse, less the set amount."},
  },
  fuse: {
    short: "Cuts the line if a pulse is too large.",
    desc: "Cuts the line for good when a pulse is larger than its rating, protecting the parts after it. A blown fuse stays blown; a Smart Breaker resets itself instead.",
    pins: {"in": "Incoming mana.", "out": "Pulses at or below the rating."},
  },
  bleed: {
    short: "Passes on what is needed and safely vents the rest.",
    desc: "Passes on only what the parts after it can take and safely vents the rest, including spare mana after a spell. It is the only part that sheds heat by itself, so use one wherever a steady source could overfill storage.",
    pins: {"in": "Incoming mana.", "out": "Only what the next parts can take."},
  },
  smartsplit: {
    short: "Shares a line between two branches by what each needs.",
    desc: "Shares one line between two branches by what each is drawing at that moment, rebalancing as parts switch on and off, or feeds branch a first and passes only what is left to b. Routing takes effort: 5% of the mana it passes turns to heat.",
    pins: {"in": "The line to share.", "cool": "Joins a cooling line, from an Active Cooler or Cooling Junction.", "a": "The first branch.", "b": "The second branch."},
  },
  breaker: {
    short: "A fuse that trips safely and resets itself.",
    desc: "Cuts the line when a pulse or steady flow goes over its limits, then closes again by itself after the reset time. Nothing is damaged when it trips. Higher limits and a faster reset cost more.",
    pins: {"in": "The line to protect.", "out": "The line, while it is within the limits."},
  },
  switch: {
    short: "The wielder's control: lets the mana behind it through.",
    desc: "The wielder's control: it holds back the power behind it and lets it through when activated, with the action you set. Each Trigger Rune is one function of the implement on the Test bench. Faster activations (a bonus action, a reaction, a thought) cost more to engrave.",
    pins: {"in": "The power it holds back.", "out": "The power, when activated."},
  },
  sigswitch: {
    short: "The wielder's control for logic: sends a signal when activated.",
    desc: "A control with no power of its own: when the wielder activates it, it sends a logic signal. Use it for abilities decided by logic, driving Enable Gates and other gates. Faster activations cost more.",
    pins: {"out": "A logic signal when activated."},
  },
  smarttrig: {
    short: "A Trigger Rune that only fires when the full cost is ready.",
    desc: "A Trigger Rune that checks first: if the storage behind it cannot pay the whole cost, it holds back instead of firing a weak or failed effect, and nothing is spent.",
    pins: {"in": "The power it releases.", "out": "The power, only when there is enough of it."},
  },
  heatsensor: {
    short: "Sends a signal when parts on its cooling line get hot.",
    desc: "Watches the heat of every part on the cooling line it joins and sends a signal while the hottest of them is at or above the set level (parts crack at 180). To watch a part with no cooler, join both to a Cooling Junction with nothing feeding it. On the Test bench, set it hot or cool under Situation; live runs read the real heat.",
    pins: {"probe": "Joins a cooling line, from an Active Cooler or Cooling Junction output.", "hot": "A logic signal while the watched heat is at or above the set level."},
  },
  delay: {
    short: "Passes what it receives on after a set time.",
    desc: "Holds whatever reaches it and passes it on after the set time, from one round to one minute, such as a trap that springs a round after it is set off. The cost is paid when it is activated.",
    pins: {"in": "A pulse, line or signal.", "out": "The same, after the delay."},
  },
  counter: {
    short: "Lets only every Nth activation through.",
    desc: "Counts the activations that reach it and lets only every Nth one through; the others stop here and cost nothing further. In a live run it keeps its count; the Test bench shows the activation that gets through.",
    pins: {"in": "The activations to count.", "reset": "A signal here starts the count again.", "out": "Every Nth activation."},
  },
  sequencer: {
    short: "Sends each activation out of the next output in turn.",
    desc: "Sends each activation out of the next of its outputs in turn (a, b, c, a…), so one trigger can alternate barrels, rotate spells or step through modes. More steps cost more. In a live run it remembers its step.",
    pins: {"in": "The activations to send on.", "reset": "A signal here returns it to output a.", "a": "Step 1.", "b": "Step 2.", "c": "Step 3 (with 3 or more steps).", "d": "Step 4 (with 4 steps)."},
  },
  finger: {
    short: "A held button that sends a logic signal.",
    desc: "A small button the wielder holds while using another function, such as a finger switch on a gauntlet. It is not a function on its own and uses no mana. Combine Finger Runes with gates to let the wielder choose options. On the Test bench, set which are held before firing.",
    pins: {"out": "A logic signal while held."},
  },
  enable: {
    short: "Passes a power line only while its signal is live.",
    desc: "A switch controlled by logic, like a transistor: it passes its power line only while its control pin is live, without using up the signal or adding mana.",
    pins: {"in": "The power line or charges it controls.", "en": "A signal (or live line) that opens it.", "out": "The power line, while open."},
  },
  relay: {
    short: "A latching switch that stays on until turned off.",
    desc: "A latching switch: once closed it stays closed, passing power through, until it is opened again. Use it to start a circuit that then keeps running on its own supply.",
    pins: {"on": "A pulse here closes it.", "in": "The power line it controls.", "off": "A pulse here opens it.", "out": "Power, while closed."},
  },
  clock: {
    short: "Fires the circuit automatically at a set interval.",
    desc: "Fires the circuit after it automatically at a set interval, so a spell is cast again and again without the wielder. It gathers the mana for each cast over the interval, so its running cost is the SP per cast spread across that time.",
    pins: {"in": "A steady supply at least as large as its running cost.", "out": "One pulse per interval."},
  },
  fault: {
    short: "Passes mana only when damage is detected.",
    desc: "Compares a scan of the implement with its intact layout and passes mana only when something is damaged, so repair spells fire only when needed. On the Test bench, switch the implement between intact and damaged to try it.",
    pins: {"in": "Incoming mana.", "out": "The mana, only while damage is detected."},
  },
  latch: {
    short: "Holds a concentration spell in place of the wielder.",
    desc: "Holds a concentration spell in place of the wielder, so they are free to concentrate on something else. Each output gets its own instance of the spell. Its running cost is the spell's SP as mana per second for each output.",
    pins: {"set": "The concentration spell to hold.", "power": "The running cost while it holds the spell; the spell ends if this cannot pay.", "release": "A pulse here ends the spell.", "out": "One instance of the spell per wire."},
  },
  and: {
    short: "Passes only when both inputs are live.",
    desc: "Passes only when both inputs are live, such as two triggers used together. With signals on both inputs it sends a signal; with mana it passes the mana and treats any signal as a condition.",
    pins: {"a": "The first input.", "b": "The second input.", "out": "Live while both inputs are live."},
  },
  or: {
    short: "Passes when either input is live.",
    desc: "Passes when either input is live. With signals it sends a signal; with mana it passes the mana and treats any signal as a condition.",
    pins: {"a": "The first input.", "b": "The second input.", "out": "Live while either input is live."},
  },
  xor: {
    short: "Passes when exactly one input is live.",
    desc: "Passes when exactly one input is live and stays shut if both are, which makes it a safety against two triggers used at once, or a way to require exactly one choice.",
    pins: {"a": "The first input.", "b": "The second input.", "out": "Live while exactly one input is live."},
  },
  nand: {
    short: "Passes its power line unless both controls are live.",
    desc: "Passes its power line unless both controls are live, like a lock that only shuts when both keys are turned. It cannot create mana, so it needs its own power line; that line can be a signal.",
    pins: {"a": "The first control.", "b": "The second control.", "in": "The power line it passes.", "out": "The power, unless both controls are live."},
  },
  nor: {
    short: "Passes its power line only while neither control is live.",
    desc: "Passes its power line only while neither control is live, so either control works as a kill switch. It cannot create mana, so it needs its own power line; that line can be a signal.",
    pins: {"a": "The first control.", "b": "The second control.", "in": "The power line it passes.", "out": "The power, while neither control is live."},
  },
  not: {
    short: "Passes its line unless the control is live.",
    desc: "Passes its line unless the control is live: a kill switch. The line it passes can be a signal.",
    pins: {"in": "The line it passes.", "ctrl": "A live line here shuts it.", "out": "The line, while the control is not live."},
  },
  lock: {
    short: "Passes mana only for the bonded owner.",
    desc: "Reads the magical signature of whoever holds the implement and passes mana only for its bonded owner.",
    pins: {"in": "Incoming mana.", "out": "The mana, only for the bonded owner."},
  },
  matrix: {
    short: "Shapes mana into the engraved spell.",
    desc: "The engraved spell pattern: mana passing through takes the spell's shape, and the more mana that reaches it, the higher the level it is cast at. It holds nothing, so it needs the spell's full cost in one pulse; a steady line with nothing to pulse it overloads it and builds heat. Attuned mana cannot shape a spell. Higher-level spells cost more to engrave. Cantrips go in a Cantrip Matrix instead.",
    pins: {"in": "A pulse carrying the spell's full cost.", "out": "The spell, ready for a modifier or emitter."},
  },
  cmatrix: {
    short: "Shapes mana into the engraved cantrip.",
    desc: "The engraved cantrip pattern: mana passing through takes the cantrip's shape. A damage cantrip grows with the mana it gets, like a caster of higher level, but only as far as its engraved pattern allows: Basic (as a 1st-level caster, 30 gp), Refined (up to 5th, 150 gp), Master (up to 11th, 600 gp) or Grand (up to 17th, 2,400 gp). Mana past that limit is spare and turns to heat. Other cantrips always cost 0.5 SP. Like a Spell Matrix it holds nothing, so it needs its whole cost in one pulse, and attuned mana cannot shape it.",
    pins: {"in": "A pulse carrying the cantrip's cost (more SP for a stronger damage cantrip, up to its pattern).", "out": "The cantrip, ready for a modifier or emitter."},
  },
  attuner: {
    short: "Gives the line the element of a socketed core.",
    desc: "Holds a monster core as a catalyst rather than a battery: mana flowing past takes on the core's element, and a damaging spell changes its damage type to match.",
    pins: {"in": "Incoming mana.", "out": "The same mana, carrying the core's element."},
  },
  resus: {
    short: "Combines life and lightning into a restorative jolt.",
    desc: "Combines life and lightning essence into a restorative jolt that restarts a creature at 0 hit points. The line must carry both elements: lightning alone only shocks, and life alone does nothing. It needs its full cost at the moment of use.",
    pins: {"in": "A pulse carrying both life and lightning.", "out": "The jolt, ready for an emitter."},
  },
  discharge: {
    short: "Launches charged mana with a projectile.",
    desc: "Binds stored charges of charged mana to a conjured projectile and launches them together, dealing force damage plus an equal amount of lightning damage. Damage doubles for each charge past the first. It takes only charged mana from a Discharge System.",
    pins: {"in": "Charged charges, together with a projectile spell.", "out": "The launched discharge, ready for an emitter."},
  },
  frostrune: {
    short: "Launches frozen mana with a projectile.",
    desc: "Binds stored charges of frozen mana to a conjured projectile and launches them together, dealing force damage plus an equal amount of cold damage. Damage doubles for each charge past the first. It takes only frozen mana from a Venting System.",
    pins: {"in": "Frozen charges, together with a projectile spell.", "out": "The launched discharge, ready for an emitter."},
  },
  flamerune: {
    short: "Launches heated mana with a projectile.",
    desc: "Binds stored charges of heated mana to a conjured projectile and launches them together, dealing force damage plus an equal amount of fire damage. Damage doubles for each charge past the first. It takes only heated mana from an Ignition System.",
    pins: {"in": "Heated charges, together with a projectile spell.", "out": "The launched discharge, ready for an emitter."},
  },
  phial: {
    short: "Sets one ability score while powered.",
    desc: "Holds the essence of one ability score. While powered it sets the wearer's score in that ability to its grade (14 to 28), unless the score is already higher. Phials are extremely rare: 25,000 gp at grade 14, doubling with each step. It draws mana continuously, more at higher grades. Strength, Dexterity and Constitution phials work through an Exoskeleton Frame; Intelligence, Wisdom and Charisma through an Inner Emitter set to the wearer.",
    pins: {"in": "A steady supply of mana.", "out": "The line, now carrying the phial's ability."},
  },
  warmsup: {
    short: "Keeps the wearer warm in extreme cold.",
    desc: "Keeps the wearer comfortable in extreme cold while it runs; they automatically succeed on saving throws against it. It runs most efficiently on heated mana (0.05 mana/s) and also accepts plain mana at three times the draw.",
    pins: {"in": "A steady line of heated or plain mana."},
  },
  coolsup: {
    short: "Keeps the wearer cool in extreme heat.",
    desc: "Keeps the wearer comfortable in extreme heat while it runs; they automatically succeed on saving throws against it. It runs most efficiently on frozen mana (0.05 mana/s) and also accepts plain mana at three times the draw.",
    pins: {"in": "A steady line of frozen or plain mana."},
  },
  drune: {
    short: "Turns mana or charges into raw damage of one type.",
    desc: "Turns plain mana or stored charges into raw damage of the set type, with no Spell Matrix: 1d6 for each full SP, or 1d6 for each stored charge. The emitter decides how it lands: a ranged attack through a tip or barrel, a melee attack or extra damage on a hit through a Contact Plate, or a Dexterity save for half through an area emitter. Bludgeoning, piercing and slashing need a projectile spell to travel any further than touch.",
    pins: {"in": "Plain mana or stored charges.", "out": "The damage, ready for an emitter."},
  },
  tlock: {
    short: "Aims a spell or rune at the target a sensor found.",
    desc: "Aims the spell or rune passing through it at the target a sensor found, instead of the spell's own target. The target must be within the final range or the cast fails; with no target it holds the spell back.",
    pins: {"in": "The spell or rune line.", "target": "A sensor packet naming the target, usually through a Packet Filter.", "out": "The aimed spell or rune, ready for an emitter."},
  },
  psensor: {
    short: "Sends out a pulse and reports the first thing it hits.",
    desc: "Each scan sends a pulse along its line of sight and reports the first solid or liquid thing it meets: its material ID, whether it is an object or a creature, its size and distance. It cannot see through solids or liquids, and it reports IDs only; a Database tells you what they mean. Every scan makes 5 heat; on a steady line it scans once a round. On the Test bench, set what it sees under Situation.",
    pins: {"in": "Power for a scan.", "cool": "Joins a cooling line, from an Active Cooler or Cooling Junction.", "spell": "A Spell Matrix line; when that spell is cast into it, the packet says it was found by spell.", "found": "A packet describing what it found."},
  },
  csensor: {
    short: "Searches for one material, even through what you calibrate it to.",
    desc: "Looks for one material and ignores everything else within its range, and can search through liquids, gases or solids if set to. Longer ranges and searching through things cost more. Each scan makes 10 heat plus 5 for each range step above 30 ft. On the Test bench, tick whether it finds its material under Situation.",
    pins: {"in": "Power for a scan.", "cool": "Joins a cooling line, from an Active Cooler or Cooling Junction.", "spell": "A Spell Matrix line; when that spell is cast into it, the packet says it was found by spell.", "found": "A packet describing what it found."},
  },
  ssensor: {
    short: "Scans creatures for something they carry or wear.",
    desc: "Scans creatures in range for a material they carry or wear, such as iron armour, and reports the creature it finds. Each scan makes 15 heat. On the Test bench, tick whether it finds a creature under Situation.",
    pins: {"in": "Power for a scan.", "cool": "Joins a cooling line, from an Active Cooler or Cooling Junction.", "spell": "A Spell Matrix line; when that spell is cast into it, the packet says it was found by spell.", "found": "A packet describing the creature found."},
  },
  concussion: {
    short: "Turns stored charges into thunderous force.",
    desc: "Turns stored charges into thunderous force. What it does depends on the emitter after it: it detonates on a hit through a Contact Plate, bursts around the wielder through a Circular Emitter, or launches the wielder through a Thrust Vent. Every effect scales with the charges used.",
    pins: {"in": "Stored charges.", "out": "The force, ready for an emitter."},
  },
  organ: {
    short: "Multiplies mana and turns it into charged mana.",
    desc: "A dragon's discharge system, harvested whole. Mana run through it is multiplied by its quality (Crude ×2 up to Exquisite ×32) and becomes charged mana, and part of the extra turns to heat (40% at Crude down to 10% at Exquisite). Fed from a Mana Cell into storage, it only runs while that storage refills, which keeps it cool between uses. Charged mana cannot shape a spell; it can only feed a Discharge Rune. Better quality costs more.",
    pins: {"in": "Plain mana.", "cool": "Joins a cooling line, from an Active Cooler or Cooling Junction.", "out": "Charged mana, multiplied by quality."},
  },
  venting: {
    short: "Multiplies mana and turns it into frozen mana.",
    desc: "A frost dragon's venting system, harvested whole. Mana run through it is multiplied by its quality (Crude ×2 up to Exquisite ×32) and becomes frozen mana, and part of the extra turns to heat (40% at Crude down to 10% at Exquisite). Fed from a Mana Cell into storage, it only runs while that storage refills, which keeps it cool between uses. Frozen mana cannot shape a spell; it can only feed a Frost Rune, an Active Cooler, a Cryo Lock or Cooling Support. Better quality costs more.",
    pins: {"in": "Plain mana.", "cool": "Joins a cooling line, from an Active Cooler or Cooling Junction.", "out": "Frozen mana, multiplied by quality."},
  },
  ignition: {
    short: "Multiplies mana and turns it into heated mana.",
    desc: "A fire dragon's ignition system, harvested whole. Mana run through it is multiplied by its quality (Crude ×2 up to Exquisite ×32) and becomes heated mana, and part of the extra turns to heat (40% at Crude down to 10% at Exquisite). Fed from a Mana Cell into storage, it only runs while that storage refills, which keeps it cool between uses. Heated mana cannot shape a spell; it can only feed a Flame Rune or Warming Support. Better quality costs more.",
    pins: {"in": "Plain mana.", "cool": "Joins a cooling line, from an Active Cooler or Cooling Junction.", "out": "Heated mana, multiplied by quality."},
  },
  cooler: {
    short: "Removes heat from the parts it is wired to.",
    desc: "Removes heat from the parts on its cooling line, spending 1 mana for each point of heat it removes. One cooler removes at most 10 heat/s; for more, join several coolers with a Cooling Junction. A bigger cooler costs more. It runs on plain mana, or on frozen mana as coolant: then it works at twice its size and each mana removes 3 heat.",
    pins: {"in": "Plain or frozen mana to run it.", "cool": "Its cooling, to a part's cool pin or a Cooling Junction."},
  },
  cryolock: {
    short: "Holds attuned charges steady so they do not leak away.",
    desc: "Stored dragon mana is unstable: a Charge Cell holding it leaks the charge a minute after filling. A Cryo Lock runs on a steady 0.05 mana/s of frozen mana and holds steady every Charge Cell on its cooling line, freezing the charge it already has. It cannot hold a Mana Cell.",
    pins: {"in": "A steady line of frozen mana.", "lock": "Joins the cooling line of the Charge Cells to hold."},
  },
  cjunction: {
    short: "Shares cooling between several parts.",
    desc: "Pools the cooling from up to six Active Coolers and shares it between any number of parts, drawing heat from whichever need it most. More inputs cost more. The Board check warns if the pool cannot keep up.",
    pins: {"c1": "Cooling from an Active Cooler.", "c2": "Cooling from a second cooler.", "c3": "Cooling from a third cooler.", "c4": "Cooling from a fourth cooler.", "c5": "Cooling from a fifth cooler.", "c6": "Cooling from a sixth cooler.", "out": "Shared cooling, to as many cool pins as you need."},
  },
  touch: {
    short: "Reduces the spell's range to touch for 1 SP less.",
    desc: "Reduces the spell's range to touch, lowering its cost by 1 SP.",
    pins: {"in": "A spell.", "out": "The spell, with a range of touch."},
  },
  object: {
    short: "Retargets the spell to an object for 1 SP less.",
    desc: "Retargets the spell to an unattended object up to the set size instead of a creature. No saving throw is needed, so it costs 1 SP less; creatures cannot be targeted. Larger sizes cost more.",
    pins: {"in": "A spell.", "out": "The spell, targeting an object."},
  },
  rider: {
    short: "Sends a transfer spell along a network signal.",
    desc: "Lets a transfer spell travel along a network signal instead of through space, so distance no longer adds to its cost. It needs a Wave Antenna or Tower Uplink after it.",
    pins: {"in": "A transfer spell.", "out": "The spell, carried on the network."},
  },
  coil: {
    short: "Recasts a spell to keep it running for longer.",
    desc: "Keeps a spell going past its normal duration by recasting it each time it would end, for as long as you set; longer settings cost more. Every recast costs the spell's full SP, so it draws mana steadily. It does nothing to instantaneous spells and never raises a spell's level.",
    pins: {"in": "A spell with a duration.", "out": "The spell, recast for the set time."},
  },
  lens: {
    short: "Adds to spell attack rolls and save DCs.",
    desc: "Sharpens the spell: adds its grade to spell attack rolls and saving throw DCs (base +5 to hit, DC 13), and the spell costs that many extra SP. Better grades cost more.",
    pins: {"in": "A spell.", "out": "The spell, with better accuracy."},
  },
  contraband: {
    short: "Blocks weapons and harmful objects in a transfer.",
    desc: "A security ward for transfer spells that refuses weapons, poisons and other harmful objects. Costs 1 SP per use.",
    pins: {"in": "A transfer spell.", "out": "The spell, with harmful objects refused."},
  },
  sieve: {
    short: "Blocks magic items in a transfer.",
    desc: "A filter for transfer spells that refuses magic items, which must go by licensed familiar post. Costs 1 SP per use.",
    pins: {"in": "A transfer spell.", "out": "The spell, with magic items refused."},
  },
  idrune: {
    short: "Stores the owner's identity as data.",
    desc: "Holds an identity. Set to a person, it holds a name, race and age, with an ID number generated from their magical signature. Set to this implement, it holds the implement's own ID: a unique hash of a serial (DV-…), so a device can be called, paired with and recognised without belonging to anyone. It runs on a trickle of power and gives out data rather than mana. Engrave it with someone's details, or leave the name and signature empty to make a blank rune that learns an ID from its set pin, such as the device it pairs with or the owner of a new transponder. A learned ID lasts until the reset pin is used (or the live run is reset).",
    pins: {"in": "A trickle of power.", "set": "A wave or data line carrying an ID (a sender, a beacon, an Identity Rune or a picked contact); the rune takes that ID.", "reset": "A signal here forgets a learned ID and goes back to what is engraved (blank if nothing is).", "data": "The identity it holds, as data.", "blank": "A logic signal while it holds no ID."},
  },
  encoder: {
    short: "Packs a payload and sender into an addressed package.",
    desc: "Packs a payload, the sender's ID and the recipient into one addressed package. The recipient comes from the to pin: a contact picked from a Database, an Identity Rune, or an incoming wave (to reply to whoever sent it). With nothing on its to pin the package has no recipient and no transponder will accept it. An addressed package with no spell in it goes out as a signal. Costs 1 SP.",
    pins: {"in": "The payload: a spell, an object to send, or just power for a signal.", "id": "The sender's identity, from an Identity Rune.", "to": "The recipient: a picked contact, an Identity Rune, or an incoming wave to reply to.", "out": "The addressed package."},
  },
  router: {
    short: "Sends a package locally, or to a fallback route.",
    desc: "Checks whether a package's recipient answers on the local wave and sends it out one way or the other.",
    pins: {"in": "An addressed package.", "local": "Packages for a recipient within local range.", "fallback": "Packages for everyone else, usually to a Tower Uplink."},
  },
  database: {
    short: "Holds records by ID: contacts, materials or anything else.",
    desc: "A table of records, each an ID with a name: contacts, materials or anything else. Devices only ever pass IDs around; a Database is how an implement knows what an ID means. A material database can use its own entries or the whole Materials menu as a master database. Entries learned during a live run last until the run is reset.",
    pins: {"in": "Power; functions running through it get a pick list on the Test bench.", "lookup": "A packet with an ID to look up (a sensor find, a pick or a lookup request).", "learn": "A wave to learn from: a tower reply, or the sender of a call, signal or beacon.", "picked": "The picked entry, as a packet.", "known": "Packets whose ID it knows, with the name added.", "unknown": "Packets whose ID it does not know, ready to ask a tower."},
  },
  pktprobe: {
    short: "Shows the packet passing through, like a test light.",
    desc: "A test light for data: it passes everything through unchanged and shows the packet on the line at that point. It draws no mana.",
    pins: {"in": "Any line.", "out": "The same line, unchanged."},
  },
  pktfilter: {
    short: "Sends a packet one way or the other by what it holds.",
    desc: "Checks one field of the packet on its line against the value you set, ignoring capitals, and sends it one way or the other. It can check who it is from or to, its type, or what a sensor found (material, state, object or creature, size, found by sight or by spell).",
    pins: {"in": "A line carrying a packet.", "pass": "Packets that match.", "other": "Packets that do not."},
  },
  pktsource: {
    short: "A test part that injects a packet onto the board.",
    desc: "A test part that constantly puts out an incoming call or parcel you write, as if a Wave Receiver had just heard it, with 1 SP to carry it. It does not exist as a real part, so take it out before the design is finished.",
    pins: {"out": "The test packet."},
  },
  scanner: {
    short: "Decides where each incoming package goes next.",
    desc: "Reads the recipient signature on each incoming package and decides whether it is delivered locally or passed on. Used in relay stations such as transfer towers. Costs 2 SP.",
    pins: {"in": "Incoming packages.", "out": "The packages, with their next stop decided."},
  },
  receiver: {
    short: "Listens for incoming calls and packages.",
    desc: "Listens on the local wave, including tower rebroadcasts, and passes on whatever arrives: calls, parcels, signals, ID beacons, tower replies and lookup requests, each with its sender's ID. It runs on a trickle of power.",
    pins: {"in": "A trickle of power.", "out": "Incoming waves, as packets."},
  },
  sigmatch: {
    short: "Separates waves addressed to this holder.",
    desc: "Compares an ID on an incoming wave with an Identity Rune, and separates the waves that match from the rest. Set it to check who the wave is addressed to (for waves meant for this holder) or who sent it (to accept only a paired or trusted device).",
    pins: {"in": "Incoming waves.", "id": "The ID to compare against, from an Identity Rune.", "match": "Waves whose ID matches.", "other": "All other waves (ignored if nothing is connected)."},
  },
  sorter: {
    short: "Separates calls from parcels.",
    desc: "Splits incoming waves by what they carry: live calls one way, sent objects the other.",
    pins: {"in": "Incoming waves.", "call": "Live calls.", "parcel": "Sent objects."},
  },
  modin: {
    short: "Where power or a signal enters a module board.",
    desc: "Used inside a module board: it is where power or a signal comes in from the Module Chip's pin. Set it to a named port to give the chip a pin of that name. Opened on its own, a power port supplies a test amount so the module can be tried by itself.",
    pins: {"out": "Whatever arrives on the chip's matching pin."},
  },
  modout: {
    short: "Where a module board sends something out.",
    desc: "Used inside a module board: it is where something leaves through the Module Chip's pin. Give it a port name to create an output pin of that name, or leave the name blank for the chip's out pin.",
    pins: {"in": "What leaves through the chip's matching pin."},
  },
  module: {
    short: "Places a whole board from the library as one chip.",
    desc: "Places a whole board from the library into this one as a single chip. With named ports, its parts run as part of this circuit, and its controls appear on the Test bench named with the chip's label (for example \"Left: A\"). Modules with only the classic pins run as a sealed unit. Its price is the price of every part on its board.",
    pins: {"in": "Power, for a classic module.", "link": "A signal from another classic module.", "out": "What a classic module puts out."},
  },
  arrival: {
    short: "Resolves the effect within 5 feet of the implement.",
    desc: "Releases whatever reaches it at a point within 5 feet of the implement, including parcels sent to the implement over the network.",
    pins: {"in": "The spell, effect or incoming parcel to release."},
  },
  focus: {
    short: "Releases a spell with its normal range and shape.",
    desc: "The pointed tip of a wand or staff: it releases a spell with the spell's own range and area.",
    pins: {"in": "The spell or effect to release."},
  },
  barrel: {
    short: "Fires at one target as a ranged attack.",
    desc: "A straight bore that fires at a single target as a ranged attack, with the set range; a longer range costs more. An area spell is fired as a shell that bursts at a point within that range. Touch and self spells cannot be fired.",
    pins: {"in": "The spell, rune or discharge to fire."},
  },
  blast: {
    short: "Sprays the effect out in a cone.",
    desc: "A flared mouth that releases in a cone of the set length; creatures in it make a saving throw instead of being attacked. A longer cone costs more. Touch and self spells cannot be spread.",
    pins: {"in": "The spell, rune or discharge to release."},
  },
  ring: {
    short: "Releases outward in every direction around the wielder.",
    desc: "A ring of vents that releases outward in every direction around the wielder, who is unaffected. A wider radius costs more. Touch and self spells cannot be spread.",
    pins: {"in": "The spell, rune or discharge to release."},
  },
  line: {
    short: "Releases in a long, narrow line.",
    desc: "A long, narrow bore that releases in a 5-foot-wide line of the set length. A longer line costs more. Touch and self spells cannot be spread.",
    pins: {"in": "The spell, rune or discharge to release."},
  },
  cube: {
    short: "Pushes a wave forward to fill a cube.",
    desc: "Pushes a flat wave out in front of the wielder, filling a cube of the set size; force in the wave pushes creatures back. A bigger wave costs more. Touch and self spells cannot be spread.",
    pins: {"in": "The spell, rune or discharge to release."},
  },
  contact: {
    short: "Releases into whatever the plate touches or strikes.",
    desc: "Releases into whatever the plate is pressed against or strikes, giving the effect a range of touch. Ranged spell attacks become melee ones, and an area spell goes off centred on the wielder. Fed by an on-hit or kinetic trigger, it releases into the creature just hit.",
    pins: {"in": "The spell, rune or force to release."},
  },
  vent: {
    short: "Pushes the wielder in the opposite direction.",
    desc: "A rear-facing vent: instead of affecting a target, the release pushes the wielder the other way.",
    pins: {"in": "The force to release."},
  },
  shock: {
    short: "Legacy part that works as a Contact Plate.",
    desc: "A legacy name for the Contact Plate, kept so older designs still open. It works exactly like a Contact Plate.",
    pins: {"in": "The spell or force to release."},
  },
  knuckle: {
    short: "Legacy part that works as a Contact Plate.",
    desc: "A legacy name for the Contact Plate, kept so older designs still open. It works exactly like a Contact Plate.",
    pins: {"in": "The spell or force to release."},
  },
  inner: {
    short: "Applies a spell or mental Phial to the implement or its wielder.",
    desc: "Directs a spell inward, onto the implement itself (for repairs or filters) or onto whoever wears or operates it. Set to the wearer, it also applies a Phial of Intelligence, Wisdom or Charisma. More repair per cast costs more.",
    pins: {"in": "The spell or Phial to apply."},
  },
  actuator: {
    short: "A telekinetic piston that moves a heavy part.",
    desc: "A telekinetic piston that works like a hydraulic ram, moving a heavy section such as a limb of a powered suit as the operator intends. It needs its own instance of Telekinesis.",
    pins: {"in": "An instance of Telekinesis."},
  },
  ward: {
    short: "Strengthens a section with each warding spell it receives.",
    desc: "A magic circle carved into a section of an implement's plating. Each instance of a warding spell it receives strengthens that section (for example Stoneskin, Shield of Faith, Protection from Energy, Armor of Agathys or Shield).",
    pins: {"in": "Instances of a warding spell."},
  },
  smallact: {
    short: "A small piston for light, precise movement.",
    desc: "A small piston for light, precise movement, such as fingers, visors, vents or latches, exerting up to 10 pounds of force. It runs on an instance of Mage Hand.",
    pins: {"in": "An instance of Mage Hand."},
  },
  gripframe: {
    short: "Applies a physical Phial to the wearer.",
    desc: "A frame of plates and braces worn around the body. Powered through a Phial of Strength, Dexterity or Constitution, it sets the wearer's score in that ability to the phial's grade, unless it is already higher. Pair it with Actuators to move a powered suit's limbs.",
    pins: {"in": "A line carrying a Strength, Dexterity or Constitution Phial."},
  },
  display: {
    short: "Shows stored data as glowing script.",
    desc: "Shows data as glowing script inside the crystal: identity records, looked-up names, lookups in progress, tower replies and picked contacts.",
    pins: {"in": "Data to show."},
  },
  antenna: {
    short: "Broadcasts on the local mana network.",
    desc: "Broadcasts short mana waves on the local network, about 1 mile: calls, ID beacons, transfers and lookup answers. Costs 1 SP per pulse.",
    pins: {"in": "Calls, transfers and answers to broadcast.", "id": "An identity line to announce as a beacon."},
  },
  uplink: {
    short: "Hands packages to the nearest tower for long-range routing.",
    desc: "Hands an addressed package, or a lookup request, to the nearest transfer tower for long-range routing. Costs 1 SP.",
    pins: {"in": "An addressed package or lookup request."},
  },
  mast: {
    short: "A tower's long-range broadcaster.",
    desc: "The main broadcaster of a relay station: it receives packages from uplinks in range, delivers them to recipients it can reach and forwards the rest to linked towers. A city-wide reach and a link to other towers cost more. Costs 4 SP per use.",
    pins: {"in": "Packages to deliver or forward."},
  },
};
COMP.sigswitch.params.trigger = COMP.switch.params.trigger;
COMP.smarttrig.params = COMP.switch.params;
COMP.proto.test = true; COMP.pktsource.test = true;   // design-only parts: listed under Testing
for (const k in COMP) { const t = INFO[k]; if (t) { COMP[k].desc = t.desc; COMP[k].short = t.short; COMP[k].pins = t.pins || {}; } else { COMP[k].desc = COMP[k].desc || ''; COMP[k].short = COMP[k].short || ''; COMP[k].pins = {}; } }

for (const k in COMP) COMP[k].type = k;

// Part prices: parts that make more mana per second or store more get expensive fast.
const TRIG_GP = { action: 0, command: 2, onhit: 4, kinetic: 4, bonus: 6, reaction: 10, thought: 20 };
function gpFor(c) {
  const d = COMP[c.type] || {}; const p = cleanParams(c.type, c.params);
  switch (c.type) {
    case 'intake': return CRYSTAL_GP[crystalRate(p)] != null ? CRYSTAL_GP[crystalRate(p)] : Math.round(40000 * Math.pow(crystalRate(p), 3));
    case 'cap': return Math.round(12 * Math.pow(+p.size, 1.8));
    case 'battery': return Math.round(25 * Math.pow(+p.cap, 2) + 2 * Math.pow(+p.flow, 1.4));   // storage is rare: a 6th-level mage holds about 32 SP
    case 'slot': return Math.round(12 * Math.pow(+p.size, 1.8) * Math.pow(Math.max(1, +p.max), 1.4));
    case 'ccell': return Math.round(12 * Math.pow(+p.size, 1.8) * ({ 60: 0.6, 600: 0.8 }[+p.decay] || 1));
    case 'core': return coreGp(p);
    case 'lens': return 40 * Math.pow(3, +p.tier - 1);
    case 'proto': return 0;
    case 'organ': case 'venting': case 'ignition': return QGP[p.quality] || 1200;
    case 'cooler': return Math.round(40 * Math.pow(Math.max(0.5, +p.size || 1), 1.3));
    case 'psensor': return { 30: 50, 60: 90, 120: 180 }[+p.range] || 50;
    case 'csensor': return (SENSE_GP[+p.range] || 50) + (p.through === 'none' ? 0 : p.through === 'all' ? 300 : p.through === 'liquid+solid' ? 200 : 100);
    case 'ssensor': return +p.range === 60 ? 260 : 120;
    case 'phial': return PHIAL_GP[+p.score] || 25000;
    case 'cjunction': return 40 + 10 * (+p.ins || 1);
    case 'latch': return 150;
    // better options cost more
    case 'switch': case 'smarttrig': case 'sigswitch': return (d.gp || 0) + (TRIG_GP[p.trigger] || 0);
    case 'sequencer': return 5 + 5 * Math.max(2, Math.min(4, Math.round(+p.steps || 3)));
    case 'matrix': { const sp = SPELLS[p.spell]; return 30 * (1 + (sp ? +sp.lvl || 0 : 0)); }
    case 'cmatrix': { const sp = SPELLS[p.spell]; return sp && sp.cscale ? CANTRIP_GP[Math.max(0, Math.min(3, +p.ctier || 0))] : 30; }
    case 'object': return { 0: 4, 1: 6, 2: 10 }[+p.size] || 6;
    case 'coil': return { 60: 4, 600: 8, 3600: 16, 28800: 32, 86400: 48 }[+p.extend] || 8;
    case 'barrel': return { 30: 40, 60: 60, 120: 100 }[+p.range] || 60;
    case 'blast': return { 15: 60, 30: 100, 60: 180 }[+p.size] || 60;
    case 'ring': return { 10: 80, 20: 130, 30: 200 }[+p.radius] || 80;
    case 'line': return { 30: 50, 60: 70, 100: 110 }[+p.length] || 70;
    case 'cube': return { 10: 50, 15: 70, 30: 140 }[+p.size] || 70;
    case 'inner': return 20 + 5 * Math.max(0, Math.round(+p.repairs || 0));
    case 'mast': return 200 + (p.reach === 'city' ? 100 : 0) + (p.link === 'yes' ? 100 : 0);
    case 'breaker': return Math.round(4 + 0.75 * Math.max(0, +p.pulse || 0) + 0.1 * Math.max(0, +p.line || 0) + (+p.reset === 6 ? 4 : 0));
    case 'fuse': return Math.max(1, Math.round((+p.rating || 0) / 6));
    case 'clock': return Math.round(30 * ({ 1: 3, 6: 2, 60: 1.5 }[+p.interval] || 1));
    case 'delay': return 8 + Math.round((+p.wait || 6) / 6) * 2;
    case 'smartsplit': return p.mode === 'need' ? 25 : 18;
    default: return d.gp || 0;
  }
}
function partGp(c, lib, depth, stack) {
  if (!c || !COMP[c.type]) return 0;
  let g = gpFor(c);
  if (c.type === 'module' && (depth || 0) < 5) { const p = cleanParams('module', c.params); const sub = p.board ? (lib || []).find(b => b && (b.key === p.board || b.name === p.board)) : null; const k = sub && (sub.key || sub.name);
    if (sub && !(stack || []).includes(k) && Array.isArray(sub.comps)) g += sub.comps.reduce((a, x) => a + partGp(x, lib, (depth || 0) + 1, (stack || []).concat(k)), 0); }
  return g;
}
function pinsOf(c) { const d = COMP[c.type]; if (!d) return { ins: [], outs: [] };
  if (c.type === 'cjunction') { const p = cleanParams('cjunction', c.params); return { ins: d.ins.slice(0, +p.ins), outs: d.outs }; }
  if (c.type === 'sequencer') { const p = cleanParams('sequencer', c.params); return { ins: d.ins, outs: d.outs.slice(0, Math.max(2, Math.min(4, Math.round(+p.steps)))) }; }
  if (c.type === 'module' && c.ports) return { ins: c.ports.ins, outs: c.ports.outs };
  return { ins: d.ins, outs: d.outs }; }
// cool pins: an Active Cooler's output, every pin on a Cooling Junction, and the cool input of a coolable part
function isCoolPin(c, port) { return port === 'cool' || !!(c && (c.type === 'cjunction' || (c.type === 'heatsensor' && port === 'probe') || (c.type === 'cryolock' && port === 'lock'))); }
// wires that carry logic signals: Finger Runes, signal-mode Trigger Runes and Charge Cell full pins, and gates fed only by those
function signalWires(board, lib) {
  const b = lib ? flatten(board, lib) : cleanBoard(board), comps = {}; b.comps.forEach(c => comps[c.id] = c); const sig = new Set();
  const srcSig = w => { const c = comps[w.from[0]]; if (!c) return false; if (c.type === 'finger') return true; if (c.type === 'ccell' && w.from[1] === 'full') return true; if (c.type === 'sigswitch') return true; if (c.type === 'idrune' && w.from[1] === 'blank') return true; if (c.type === 'modin') { const p = cleanParams('modin', c.params); if (p.pin === 'port' && p.kind === 'signal') return true; } return false; };
  const PASS = ['and', 'or', 'xor', 'nand', 'nor', 'not', 'diode', 'merger'];
  for (const w of b.wires) if (srcSig(w)) sig.add(w.id);
  for (let k = 0; k < 20; k++) { let changed = false;
    for (const c of b.comps) if (PASS.includes(c.type)) { const ins = b.wires.filter(w => w.to[0] === c.id); if (!ins.length || !ins.every(w => sig.has(w.id))) continue;
      for (const w of b.wires) if (w.from[0] === c.id && !sig.has(w.id)) { sig.add(w.id); changed = true; } }
    if (!changed) break; }
  return [...new Set([...sig].map(id => String(id).split('~')[0]))];
}
// ---- modules with named ports: their chips are expanded into the parent circuit (flattened) before it runs
const portName = s => String(s == null ? '' : s).trim().replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 24);
function isPorted(sub) { return !!(sub && Array.isArray(sub.comps) && sub.comps.some(x => (x.type === 'modin' && (x.params || {}).pin === 'port') || (x.type === 'modout' && portName((x.params || {}).name)))); }
function portsOfBoard(sub) {
  const ins = [], outs = [];
  for (const x of (sub && sub.comps) || []) { const p = cleanParams(x.type, x.params);
    if (x.type === 'modin') { const n = p.pin === 'port' ? (portName(p.name) || 'in') : p.pin; if (!ins.includes(n)) ins.push(n); }
    if (x.type === 'modout') { const n = portName(p.name) || 'out'; if (!outs.includes(n)) outs.push(n); } }
  return { ins, outs };
}
const findBoard = (lib, key) => key ? (lib || []).find(b => b && (b.key === key || b.name === key)) : null;
// give every ported Module Chip its current pin list from the library
function withPorts(board, lib) {
  if (!board || !Array.isArray(board.comps)) return board;
  return Object.assign({}, board, { comps: board.comps.map(c => { if (!c || c.type !== 'module') return c; const sub = findBoard(lib, (c.params || {}).board);
    const n = Object.assign({}, c); if (isPorted(sub)) n.ports = portsOfBoard(sub); else delete n.ports; return n; }) });
}
function flatten(board, lib, depth, stack) {
  const b = cleanBoard(withPorts(board, lib)); depth = depth || 0; stack = stack || [];
  let comps = b.comps.slice(), wires = b.wires.slice(); const owner = Object.assign({}, board.owner || {});
  for (const chip of b.comps) {
    if (chip.type !== 'module' || depth > 5) continue;
    const sub0 = findBoard(lib, chip.params.board); if (!isPorted(sub0)) continue;
    const key = sub0.key || sub0.name; if (stack.includes(key)) continue;
    const sub = flatten(sub0, lib, depth + 1, stack.concat(key)), pre = chip.id + '/', label = portName(chip.params.label) || sub0.name || 'Module';
    const inT = {}, outS = {}, modin = {}, modout = {};
    for (const x of sub.comps) { const p = cleanParams(x.type, x.params); if (x.type === 'modin') modin[x.id] = p.pin === 'port' ? (portName(p.name) || 'in') : p.pin; if (x.type === 'modout') modout[x.id] = portName(p.name) || 'out'; }
    for (const x of sub.comps) if (!modin[x.id] && !modout[x.id]) {
      const n = { id: pre + x.id, type: x.type, x: chip.x, y: chip.y, params: Object.assign({}, x.params) };
      if ((isTrig(x.type) || x.type === 'finger') && n.params.label != null) n.params.label = `${label}: ${n.params.label}`;
      if (x.ports) n.ports = x.ports; comps.push(n); owner[n.id] = owner[chip.id] || chip.id; }
    for (const w of sub.wires) {
      if (modin[w.from[0]]) { (inT[modin[w.from[0]]] = inT[modin[w.from[0]]] || []).push([pre + w.to[0], w.to[1]]); continue; }
      if (modout[w.to[0]]) { (outS[modout[w.to[0]]] = outS[modout[w.to[0]]] || []).push([pre + w.from[0], w.from[1]]); continue; }
      wires.push({ id: pre + w.id, from: [pre + w.from[0], w.from[1]], to: [pre + w.to[0], w.to[1]] }); }
    const nw = [];
    for (const w of wires) {
      if (w.to[0] === chip.id) { (inT[w.to[1]] || []).forEach((t, k) => nw.push({ id: `${w.id}~${k}`, from: w.from.slice(), to: t.slice() })); continue; }
      if (w.from[0] === chip.id) { (outS[w.from[1]] || []).forEach((s, k) => nw.push({ id: `${w.id}~${k}`, from: s.slice(), to: w.to.slice() })); continue; }
      nw.push(w); }
    wires = nw; comps = comps.filter(c => c.id !== chip.id);
  }
  return { name: b.name, key: b.key, lore: b.lore, comps, wires, owner };
}
function defParams(type) { const o = {}; const ps = (COMP[type] && COMP[type].params) || {}; for (const k in ps) o[k] = ps[k].def; return o; }
// ---- input cleaning: anything read from a save, an import or a text box goes through here first
function cleanParam(spec, v) {
  if (spec.opts && spec.opts.length) { const hit = spec.opts.find(o => String(o[0]) === String(v)); if (hit) return hit[0];
    if (spec.opts.every(o => typeof o[0] === 'number')) { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); if (isFinite(n)) { const ns = spec.opts.map(o => o[0]); return Math.max(Math.min(...ns), Math.min(Math.max(...ns), n)); } }
    return spec.def; }
  if (spec.type === 'number') { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); if (!isFinite(n)) return spec.def; return Math.max(spec.min != null ? spec.min : 0, Math.min(spec.max != null ? spec.max : 1e6, n)); }
  if (spec.type === 'board') return v == null || typeof v === 'object' ? '' : String(v).slice(0, 200);
  if (spec.type === 'list') { const out = [], seen = new Set(); for (const e of Array.isArray(v) ? v : []) { if (!e || typeof e !== 'object') continue; const id = String(e.id || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40), name = String(e.name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60); if (!id || seen.has(id)) continue; seen.add(id); out.push({ id, name: name || id, notes: String(e.notes || '').slice(0, 200) }); if (out.length >= 200) break; } return out; }
  return v == null || typeof v === 'object' ? spec.def : String(v).slice(0, 200);
}
function cleanParams(type, params) { const ps = (COMP[type] && COMP[type].params) || {}, o = {}, src = params && typeof params === 'object' ? params : {}; for (const k in ps) o[k] = k in src ? cleanParam(ps[k], src[k]) : ps[k].def; return o; }
const finiteNum = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };
function cleanBoard(b) {
  if (!b || typeof b !== 'object') return { name: 'Untitled', key: '', lore: '', comps: [], wires: [] };
  const seen = new Set(), comps = [];
  for (let c of Array.isArray(b.comps) ? b.comps : []) {
    if (!c || typeof c !== 'object' || !COMP[c.type] || c.id == null || seen.has(String(c.id))) continue; seen.add(String(c.id));
    if (c.type === 'switch' && c.params && c.params.mode === 'signal') c = Object.assign({}, c, { type: 'sigswitch' });
    if ((c.type === 'matrix' || c.type === 'cmatrix') && c.params && SPELLS[c.params.spell]) { const lv = SPELLS[c.params.spell].lvl;   // cantrips live in a Cantrip Matrix, levelled spells in a Spell Matrix
      if (c.type === 'matrix' && !lv) c = Object.assign({}, c, { type: 'cmatrix', params: Object.assign({ ctier: '0' }, c.params) });
      else if (c.type === 'cmatrix' && lv) c = Object.assign({}, c, { type: 'matrix', params: { spell: c.params.spell } }); }
    if (c.type === 'cooler' && c.params && c.params.size != null && !COOLER_SIZES.map(String).includes(String(c.params.size))) { const v = +c.params.size || 1; const n = COOLER_SIZES.reduce((b, x) => Math.abs(x - v) < Math.abs(b - v) || (Math.abs(x - v) === Math.abs(b - v) && x > b) ? x : b, 1); c = Object.assign({}, c, { params: Object.assign({}, c.params, { size: String(v >= 10 ? 10 : n) }) }); }
    if (c.type === 'core' && c.params && c.params.grade != null && c.params.cr == null) c = Object.assign({}, c, { params: Object.assign({}, c.params, { cr: Math.min(30, Math.max(6, (+c.params.grade || 6) + 5)) }) }); // older cores were set by SP
    const nc = { id: String(c.id), type: c.type, x: Math.max(0, Math.min(200, Math.round(finiteNum(c.x, 0)))), y: Math.max(0, Math.min(200, Math.round(finiteNum(c.y, 0)))), params: cleanParams(c.type, c.params) };
    if (c.type === 'module' && c.ports && Array.isArray(c.ports.ins) && Array.isArray(c.ports.outs)) { const okP = a => [...new Set(a.filter(x => typeof x === 'string' && x.length && x.length < 30))].slice(0, 8); nc.ports = { ins: okP(c.ports.ins), outs: okP(c.ports.outs) }; }
    comps.push(nc);
  }
  const byId = {}; comps.forEach(c => byId[c.id] = c); const wseen = new Set(), wires = [];
  for (let w of Array.isArray(b.wires) ? b.wires : []) {
    if (!w || !Array.isArray(w.from) || !Array.isArray(w.to)) continue;
    const a = byId[w.from[0]], z = byId[w.to[0]]; if (!a || !z || a === z) continue;
    if (a.type === 'cjunction' && /^o[1-6]$/.test(w.from[1])) w = Object.assign({}, w, { from: [w.from[0], 'out'] }); // junctions now have one output
    if (!pinsOf(a).outs.includes(w.from[1]) || !pinsOf(z).ins.includes(w.to[1])) continue;
    const k = w.from.join('|') + '>' + w.to.join('|'); if (wseen.has(k)) continue; wseen.add(k);
    const n = { id: String(w.id != null ? w.id : 'w' + wires.length), from: [a.id, w.from[1]], to: [z.id, w.to[1]] };
    if (z.type === 'antenna' && w.to[1] === 'in' && a.type === 'idrune' && w.from[1] === 'data') n.to[1] = 'id'; // ID beacons moved to their own pin
    if (Array.isArray(w.pts)) { const pts = w.pts.filter(q => Array.isArray(q) && isFinite(q[0]) && isFinite(q[1])).map(q => [+q[0], +q[1]]); if (pts.length) n.pts = pts; }
    wires.push(n);
  }
  return { name: typeof b.name === 'string' && b.name.trim() ? b.name.slice(0, 120) : 'Untitled', key: b.key != null ? String(b.key) : '', lore: typeof b.lore === 'string' ? b.lore.slice(0, 4000) : '', comps, wires, ...(b.preset === true ? { preset: true } : {}), ...(typeof b.updated === 'string' && b.updated.length < 40 ? { updated: b.updated } : {}) };
}
// a wave that really arrived from another implement in a linked live run
const PKT_TYPES = ['call', 'parcel', 'signal', 'beacon', 'spell'];
function cleanPacket(x) { if (!x || typeof x !== 'object') return null; const t = v => v == null ? null : String(v).slice(0, 80);
  const idp = v => v && typeof v === 'object' && v.id ? { id: t(v.id), name: t(v.name) || t(v.id), race: t(v.race) || '', age: t(v.age) || '' } : null;
  return { type: PKT_TYPES.includes(x.type) ? x.type : 'signal', sender: idp(x.sender), recipientId: t(x.recipientId), recipient: t(x.recipient), spell: t(x.spell), item: t(x.item), via: t(x.via), pid: t(x.pid) }; }
function cleanCtx(ctx) {
  const d = defaultCtx(), c = Object.assign({}, d, ctx && typeof ctx === 'object' ? ctx : {});
  const oneOf = (k, list) => { if (!list.includes(c[k])) c[k] = d[k]; };
  c.bonded = c.bonded !== false && c.bonded !== 'false' && c.bonded !== 0;
  oneOf('recipient', ['local', 'city', 'remote', 'unknown']); if (!ITEMS[c.item]) c.item = d.item;
  oneOf('target', ['zero', 'awake', 'dead']); oneOf('inType', ['call', 'parcel', 'reply', 'lookup', 'signal', 'beacon']); oneOf('inTo', ['me', 'other']);
  if (c.held != null && c.held !== 'off') c.held = 'held'; if (c.relay != null && c.relay !== 'off') c.relay = 'on';
  c.damaged = !!c.damaged && c.damaged !== 'false';
  { const f = {}; if (c.fingers && typeof c.fingers === 'object') for (const k in c.fingers) if (c.fingers[k] === true || c.fingers[k] === 1 || c.fingers[k] === 'true') f[String(k).slice(0, 40)] = true; c.fingers = f; }
  { const u = {}; if (c.chargeUse && typeof c.chargeUse === 'object') for (const k in c.chargeUse) { const n = Math.floor(+c.chargeUse[k]); if (n >= 1 && n <= 20) u[String(k).slice(0, 40)] = n; } c.chargeUse = u; }
  for (const k of ['recipientName', 'inFrom']) c[k] = typeof c[k] === 'string' ? c[k].slice(0, 80) : d[k];
  for (const k of ['inReplyId', 'inLookupId']) if (c[k] != null) c[k] = String(c[k]).slice(0, 40);
  if (c.inPacket != null) c.inPacket = cleanPacket(c.inPacket);
  return c;
}

// ---------------------------------------------------------------- signals
let SIGN = 0;
function sig(mana, srcId, kind) {
  return { kind: kind || 'pulse', mana, regen: 0, stored: 0, el: [], spell: null, mods: { adj: 0 }, data: null,
    diode: false, bleed: false, cap: null, src: srcId ? { [srcId]: 1 } : {}, trace: [], uid: ++SIGN };
}
function clone(s) {
  return Object.assign({}, s, { el: s.el.slice(), mods: Object.assign({}, s.mods), data: s.data ? Object.assign({}, s.data) : null,
    src: Object.assign({}, s.src), trace: s.trace.slice(), filters: (s.filters || []).slice(), hops: (s.hops || []).slice() });
}
function scale(s, f) { const c = clone(s); if (c.kind !== 'data') { c.mana *= f; c.regen *= f; c.stored *= f; } return c; }

// Combine several signals arriving at one component. Returns {sig, warn}
// ask a tower implement from the library what an ID is: it runs the tower's own circuit with a lookup request
function towerAnswer(id, lib, ctx) {
  if (ctx && ctx._tower) return { none: true };
  const towers = (lib || []).filter(b => b && Array.isArray(b.comps) && b.comps.some(c => c.type === 'receiver') && b.comps.some(c => c.type === 'database') && b.comps.some(c => c.type === 'mast' || c.type === 'antenna' || c.type === 'uplink'));
  const t = towers.find(b => /tower/i.test(b.name || '')) || towers[0]; if (!t) return { none: true };
  try { const a = analyse(t, Object.assign({}, cleanCtx({}), { inType: 'lookup', inLookupId: id, inFrom: 'a device', _tower: true }), lib);
    const f = a.fns.find(x => x.incoming); const r = f && f.results.find(x => x.reply);
    if (!r) return { tower: t.name, name: null, silent: true };
    return { tower: t.name, name: r.reply.name };
  } catch (e) { return { none: true }; }
}
// can a locked target be reached at this range?
function lockCheck(x, range) {
  if (!x || !x.dist) return {}; const rg = String(range || '');
  const reach = /^touch/i.test(rg) ? 5 : /^self/i.test(rg) ? 0 : (+((rg.match(/(\d+)/) || [])[1]) || 0);
  if (reach && x.dist > reach) return { fail: `The locked target is ${x.dist} ft away, beyond this range (${rg})` };
  if (/^self/i.test(rg)) return { fail: 'A self-range effect can\'t be aimed at a locked target' };
  return {};
}
// a sensed target in words
function senseDesc(x) {
  if (!x) return 'nothing';
  if (!x.mat) return x.bySpell ? `what ${x.spell} found` : 'an unknown target';
  const m = x.name ? x.name.toLowerCase() : `unidentified (${x.mat})`;
  return (x.kind === 'creature' ? `a creature carrying ${m}` : `${/^[aeiou]/.test(m) ? 'an' : 'a'} ${m} object`) + ` (${x.size}, ${x.dist} ft away)`;
}
// what a packet holds, as label/value pairs for the trace and wire tags
function packetFields(d) {
  if (!d) return [];
  const f = [];
  if (d.incoming) { f.push(['Type', d.incoming.type === 'parcel' ? 'Parcel' : 'Call'], ['From', d.incoming.from || '?'], ['To', d.incoming.toMe ? (d.incoming.who || 'this implement') : 'someone else']); if (d.incoming.mine) f.push(['Checked against', d.incoming.mine]); }
  if (d.addressed) { f.push(['Type', 'Package'], ['To', (d.recipient || '?') + (d.recipientId ? ` (${d.recipientId})` : '')], ['Sender', d.sender ? `${d.sender.name} (${d.sender.id})` : 'anonymous']); }
  if (d.entry) f.push(['Picked', `${d.entry.name} (${d.entry.id})`]);
  if (d.lookup) f.push(['Looking up', d.lookup.id]);
  if (d.reply) f.push(['Tower reply', d.reply.name ? `${d.reply.id} is ${d.reply.name}` : `${d.reply.id} is unknown to the tower`]);
  if (d.sense) { const x = d.sense; if (x.mat) { f.push(['Found', x.name ? `${x.name} (${x.mat})` : `${x.mat} (unidentified)`], ['Kind', x.kind === 'creature' ? 'creature carrying it' : 'object'], ['Size', x.size], ['Distance', x.dist + ' ft']); }
    f.push(['By sight', x.bySight ? 'yes' : 'no'], ['By spell', x.bySpell ? `yes (${x.spell})` : 'no']); }
  if (d.id && !d.addressed && !d.incoming) f.push(['Identity', `${d.name} · ${d.race} · age ${d.age}`], ['ID', d.id]);
  return f;
}
// one line of a packet's trace: what this part did with it
function hopNote(c, p, s, st) {
  const d = s.data || {};
  switch (c.type) {
    case 'idrune': return `Stamped ${d.name} · ${d.id}`;
    case 'encoder': return `Addressed to ${d.recipient || '?'}${d.recipientId ? ` (${d.recipientId})` : ''}${d.sender ? ` from ${d.sender.name} (${d.sender.id})` : ', with no sender'}`;
    case 'receiver': return d.incoming ? `Heard a ${d.incoming.type} from ${d.incoming.from}` : 'Heard a wave';
    case 'lock': return 'Holder is the bonded owner: passed';
    case 'enable': return 'Gate open (en is live): passed';
    case 'pktsource': return `Test packet: a ${d.incoming ? d.incoming.type : 'packet'} from ${d.incoming ? d.incoming.from : '?'}`;
    default: return st.note || 'Passed through';
  }
}
function combine(list) {
  list = list.filter(Boolean);
  if (!list.length) return { sig: null };
  // logic signals merge into one live signal; mixed with mana they only act as conditions, so the mana goes on
  if (list.every(s => s.kind === 'logic')) { const o = clone(list[0]); for (const s of list.slice(1)) { Object.assign(o.src, s.src); o.trace = [...new Set(o.trace.concat(s.trace))]; } return { sig: o }; }
  if (list.some(s => s.kind === 'logic')) list = list.filter(s => s.kind !== 'logic');
  if (list.length === 1) return { sig: clone(list[0]) };
  const out = clone(list[0]); let warn = null;
  for (let i = 1; i < list.length; i++) {
    const s = list[i];
    out.mana += s.mana; out.regen += s.regen; out.stored += s.stored;
    for (const e of s.el) if (!out.el.includes(e)) out.el.push(e);
    if (s.data && !out.data) { out.data = Object.assign({}, s.data); out.hops = (s.hops || []).slice(); }
    if (s.spell) { if (out.spell && out.spell !== s.spell) return { sig: null, fail: 'Two different spell patterns meet here and cancel out' }; out.spell = s.spell; }
    if (s.attune) { if (out.attune && out.attune !== s.attune) return { sig: null, fail: `${s.attune} and ${out.attune} mana meet here and cancel out` }; out.attune = s.attune; }
    for (const k in s.mods) if (k === 'adj') out.mods.adj = Math.max(out.mods.adj, s.mods.adj); else out.mods[k] = out.mods[k] || s.mods[k];
    if (s.data) out.data = Object.assign(out.data || {}, s.data);
    Object.assign(out.src, s.src); out.trace = [...new Set(out.trace.concat(s.trace))];
    out.filters = [...new Set((out.filters || []).concat(s.filters || []))];
    if (s.link) out.link = true;
    if (s.charges) { out.charges = (list[0] === s ? 0 : (out.charges || 0)) + s.charges; out.chargeSize = s.chargeSize; const m = Object.assign({}, list[0] === s ? {} : (out.chargeFrom || {})); for (const k in (s.chargeFrom || {})) m[k] = (m[k] || 0) + s.chargeFrom[k]; out.chargeFrom = m; if (s.chargeShort) out.chargeShort = s.chargeShort; if (s.chargeChoice) out.chargeChoice = s.chargeChoice; }
    out.bleed = out.bleed || s.bleed; if (s.cap != null) out.cap = out.cap == null ? s.cap : Math.min(out.cap, s.cap);
    if (s.kind === 'pulse') out.kind = 'pulse';
    if (s.kind !== 'data' && out.kind !== 'data') {}
  }
  const live = list.filter(s => s.kind === 'pulse' && s.mana > 0);
  const srcSets = new Set(live.map(s => Object.keys(s.src).sort().join(',')));
  if (live.length > 1 && live.some(s => !s.diode)) {
    const lost = out.mana * 0.25; out.mana -= lost;
    warn = `Backflow: ${fmt(lost)} SP leaked where two live lines joined without diodes`;
  }
  out.diode = false;
  return { sig: out, warn };
}
function summ(s) {
  if (!s) return null;
  return { kind: s.kind, mana: s.kind === 'data' ? 0 : (s.kind === 'charge' ? 1 : s.mana), regen: s.regen, stored: s.stored, el: s.el.slice(),
    spell: s.spell ? SPELLS[s.spell].name : null, adj: s.mods.adj || 0,
    mods: Object.keys(s.mods).filter(k => k !== 'adj' && k !== 'size' && k !== 'lens' && s.mods[k]), lens: s.mods.lens || 0,
    filters: (s.filters || []).slice(), cap: s.cap, bleed: s.bleed, diode: s.diode,
    data: s.data ? (s.data.incoming ? `incoming ${s.data.incoming.type} from ${s.data.incoming.from}` : s.data.addressed ? `addressed package → ${s.data.recipient}` : s.data.id ? `ID card ${s.data.name} · ${s.data.id}` : 'data') : null };
}
function fmt(n) { return (Math.round(n * 10) / 10).toString(); }

// ---------------------------------------------------------------- evaluation
// board: {comps:[{id,type,x,y,params}], wires:[{id,from:[cid,port],to:[cid,port]}]}
function run(board, pressed, ctx, lib) {
  board = cleanBoard(board); ctx = cleanCtx(ctx); pressed = pressed && typeof pressed === 'object' ? pressed : {};
  ctx = Object.assign(defaultCtx(), ctx || {});
  const comps = {}; board.comps.forEach(c => comps[c.id] = c);
  const wires = board.wires.filter(w => comps[w.from[0]] && comps[w.to[0]]);
  const inW = {}, outW = {};
  for (const w of wires) { (inW[w.to[0]] = inW[w.to[0]] || []).push(w); (outW[w.from[0]] = outW[w.from[0]] || []).push(w); }
  // topological order
  const indeg = {}; board.comps.forEach(c => indeg[c.id] = 0);
  const coolW0 = w => isCoolPin(comps[w.from[0]], w.from[1]);
  const lateW = w => comps[w.to[0]] && comps[w.to[0]].type === 'idrune' && (w.to[1] === 'set' || w.to[1] === 'reset');   // memory inputs: read after the pass, so set-when-blank logic is not a loop
  const coolW = w => coolW0(w) || lateW(w);
  for (const w of wires) if (!coolW(w)) indeg[w.to[0]]++;
  const order = [], q = board.comps.filter(c => !indeg[c.id]).map(c => c.id);
  const deg = Object.assign({}, indeg);
  while (q.length) { const id = q.shift(); order.push(id); for (const w of outW[id] || []) if (!coolW(w) && --deg[w.to[0]] === 0) q.push(w.to[0]); }
  const looped = board.comps.filter(c => !order.includes(c.id)).map(c => c.id);

  const wireSig = {};   // wire id -> signal
  const coolMiswired = wires.filter(w => isCoolPin(comps[w.to[0]], w.to[1]) !== isCoolPin(comps[w.from[0]], w.from[1]));
  // cooling networks: coolers, junctions and the parts they cool, joined by cool wires
  const coolAdj = {}; for (const w of wires) if (coolW(w) && isCoolPin(comps[w.to[0]], w.to[1])) { (coolAdj[w.from[0]] = coolAdj[w.from[0]] || []).push(w.to[0]); (coolAdj[w.to[0]] = coolAdj[w.to[0]] || []).push(w.from[0]); }
  const coolNet = id => { const seen = new Set([id]), st = [id]; while (st.length) { const u = st.pop(); for (const v of coolAdj[u] || []) if (!seen.has(v)) { seen.add(v); st.push(v); } }
    const all = [...seen].map(x => comps[x]); return { ids: [...seen].sort().join(','), coolers: all.filter(x => x.type === 'cooler'), junctions: all.filter(x => x.type === 'cjunction'), targets: all.filter(x => COOLABLE.includes(x.type)), locks: all.filter(x => x.type === 'cryolock'), sensors: all.filter(x => x.type === 'heatsensor') }; };
  const chainIdx = id => { let n = 0, cur = id; for (let k = 0; k < 20; k++) { const w = (inW[cur] || []).find(x => x.to[1] === 'in' && x.from[1] === 'overflow' && comps[x.from[0]] && comps[x.from[0]].type === 'ccell'); if (!w) break; n++; cur = w.from[0]; } return n; };
  const coolOut = {};
  const coolCapOf = cc => coolOut[cc.id] != null ? coolOut[cc.id] : +cleanParams('cooler', cc.params).size;
  const coolPool = net => net.coolers.reduce((a, cc) => a + coolCapOf(cc), 0);
  // stored charges keep the essence of whatever charged them (dragon systems, core sockets, cores upstream)
  const inheritEssence = (id, o) => {
        const seen = new Set(), stack = [id];
        while (stack.length) { const cur = stack.pop(); for (const w of inW[cur] || []) { if (coolW(w)) continue; const u = w.from[0]; if (seen.has(u)) continue; seen.add(u); stack.push(u);
          const uc = comps[u], up = cleanParams(uc.type, uc.params);
          if (isDragon(uc.type)) { const at = ATTUNE[uc.type]; if (!o.el.includes(ATT_EL[at])) o.el.push(ATT_EL[at]); o.attune = o.attune || at; o.mods.draconic = uc.type; }
          if (uc.type === 'attuner' && !o.el.includes(up.el)) o.el.push(up.el);
          if (uc.type === 'core' && up.el !== 'none' && !o.el.includes(up.el)) o.el.push(up.el); } }
  };
  // a Cryo Lock counts as running when frozen mana reaches its in pin (a Venting System upstream)
  const lockReady = lid => { const seen = new Set(), stack = [lid]; while (stack.length) { const cur = stack.pop(); for (const w of inW[cur] || []) { if (coolW(w)) continue; const u = w.from[0]; if (seen.has(u)) continue; seen.add(u); if (comps[u] && comps[u].type === 'venting') return true; stack.push(u); } } return false; };
  // charge rules (Charge Slot "Releases", Trigger Rune "Charges used"): take a set number from the stored charges
  const takeCharges = (o, use) => { const from = Object.assign({}, o.chargeFrom || {}), res = {}; let left = use;
    while (left > 0) { const k = Object.keys(from).sort((a, b) => from[b] - from[a])[0]; if (!k || from[k] <= 0) break; from[k]--; res[k] = (res[k] || 0) + 1; left--; }
    o.chargeFrom = res; o.charges = use; o.mana = use * (o.chargeSize || 1); };
  const applyRule = (o, mode, count, key) => { if (!mode || mode === 'all' || !o.charges) return; const avail = o.charges; count = Math.max(1, Math.floor(+count || 1));
    if (mode === 'exact') { if (avail < count) { o.chargeShort = `Needs exactly ${count} charge${count > 1 ? 's' : ''}, but only ${avail} ${avail === 1 ? 'is' : 'are'} stored`; return; } takeCharges(o, count); return; }
    const mx = Math.min(count, avail), ch = ctx.chargeUse && ctx.chargeUse[key]; const use = ch >= 1 ? Math.min(mx, ch) : mx; o.chargeChoice = { key, max: mx, use }; takeCharges(o, use); };
  const status = {};    // comp id -> {state:'on'|'off'|'fail'|'idle', note}
  const results = [];
  const sources = {};
  const warns = [];
  const log = [];
  const metered = {};
  const costs = [], modules = []; let modOut = null; const dragonHeat = {};
  for (const w of coolMiswired) warns.push({ id: w.to[0], msg: isCoolPin(comps[w.from[0]], w.from[1]) ? 'A cooling output (from an Active Cooler or Cooling Junction) only connects to a cool pin or a Cooling Junction' : 'A cool pin only accepts cooling from an Active Cooler or Cooling Junction', issue: true });
  looped.forEach(id => status[id] = { state: 'fail', note: 'Part of a loop: mana would circle forever, so it is cut out' });

  for (const id of order) {
    const c = comps[id], def = COMP[c.type]; if (!def) continue;
    const p = cleanParams(c.type, c.params);
    const pins = pinsOf(c); const ins = {}; for (const port of pins.ins) ins[port] = [];
    for (const w of inW[id] || []) if (wireSig[w.id] && ins[w.to[1]]) ins[w.to[1]].push(wireSig[w.id]);
    const st = { state: 'idle', note: '' }; status[id] = st;
    const inLog = (inW[id] || []).filter(w => wireSig[w.id]).map(w => ({ port: w.to[1], from: w.from[0], sig: summ(wireSig[w.id]) }));
    const resStart = results.length;
    let out = {}; // port -> signal
    const one = port => { const r = combine(ins[port] || []); if (r.warn) { st.warn = r.warn; warns.push({ id, msg: r.warn }); } if (r.fail) { st.state = 'fail'; st.note = r.fail; } return r.sig; };
    const anyIn = () => pins.ins.some(port => (ins[port] || []).length);
    const powered = s => s && (s.kind === 'data' || s.kind === 'logic' || s.mana > 0 || s.regen > 0);
    // logic signals only mean something to logic parts; anywhere else they are ignored (and flagged)
    { const ok = LOGIC_PINS[c.type]; let dropped = false;
      for (const port in ins) { if (ok === true || (ok && ok.includes(port))) continue; const before = ins[port].length; ins[port] = ins[port].filter(x => x.kind !== 'logic'); if (ins[port].length < before) dropped = true; }
      if (dropped) { st.warn = `A logic signal reaches the ${def.name}, which needs mana: the signal does nothing here`; warns.push({ id, msg: `${def.name}: a logic signal reaches it, but it needs mana. Use an Enable Gate to let the signal switch a power line`, issue: true }); } }
    const drawFrom = (s, n) => {
      if (!s || s.kind === 'data' || !n) return s;
      const m = s.kind === 'charge' ? 1 : s.mana;
      if (m + 1e-9 < n) { st.state = 'fail'; st.note = `Underpowered: needs ${n} SP, but only ${fmt(m)} arrives`; return null; }
      const c2 = clone(s); if (c2.kind === 'charge') { c2.kind = 'pulse'; c2.mana = 1; } c2.mana -= n; return c2;
    };
    const pass = s => { if (s) { s.trace.push(id); st.state = st.state === 'fail' ? 'fail' : 'on'; } return s; };

    switch (c.type) {
      case 'intake': case 'proto': if (crystalInModule(board, id, ctx)) { st.state = 'fail'; st.note = ctx.moduleIn || String(id).includes('/') ? 'Crystals do not work inside a Module Chip: power the module through its power port instead' : 'This board is a module, and crystals do not work inside a Module Chip: once the chip is placed this crystal has no effect. Power the module through a power port instead'; warns.push({ id, msg: `${COMP[c.type].name}: ${st.note}`, issue: true }); break; }
        if (id !== firstCrystal(board)) { st.state = 'fail'; st.note = 'Only one crystal works in an implement, so this one has no effect'; warns.push({ id, msg: `Extra ${COMP[c.type].name}: only one crystal works in an implement, so this one has no effect`, issue: true }); break; }
        if (c.type === 'proto') { const rate = +p.rate || 0; const s = sig(1, id, 'charge'); s.regen = rate; sources[id] = { kind: 'intake', rate }; if (rate <= 0) { st.state = 'off'; st.note = 'Set to 0 mana/s'; break; } out.out = pass(s); break; }
        { const rate = crystalRate(p); const s = sig(1, id, 'charge'); s.regen = rate; sources[id] = { kind: 'intake', rate }; out.out = pass(s); break; }
      case 'relay': case 'latch': {
        const rly = c.type === 'relay';
        // the concentration spell wired in behind the set pin (structural, so it is known even before casting)
        let concSpell = null;
        if (!rly) { const seen = new Set(), stk = (inW[id] || []).filter(w => w.to[1] === 'set').map(w => w.from[0]);
          while (stk.length && !concSpell) { const u = stk.pop(); if (seen.has(u)) continue; seen.add(u); const uc = comps[u]; if (!uc) continue;
            if (isMatrix(uc.type)) { concSpell = cleanParams(uc.type, uc.params).spell; break; } for (const w of inW[u] || []) stk.push(w.from[0]); } }
        const instances = (outW[id] || []).filter(w => w.from[1] === 'out' && comps[w.to[0]] && COMP[comps[w.to[0]].type] && COMP[comps[w.to[0]].type].emitter).length; // only parts that use the held spell count
        const spellSP = concSpell ? tierCosts(SPELLS[concSpell])[0] : 0;
        const up = rly ? 0 : (p.mode === 'manual' ? (+p.upkeep || 0) : spellSP * Math.max(1, instances));
        const pw = one(rly ? 'in' : 'power'), sIn = one(rly ? 'on' : 'set'), rel = one(rly ? 'off' : 'release');
        let held = ctx.live && ctx.live.held ? !!ctx.live.held[id] : (rly ? ctx.relay !== 'off' : ctx.held !== 'off');
        const supply = pw ? (pw.kind === 'charge' ? pw.regen : pw.mana * MANA_PER_SP) : 0;
        const bank = pw && pw.bank || 0, bankFill = pw && pw.bankFill || 0;
        if (sIn && sIn.kind === 'pulse' && sIn.mana > 0 && sIn.trigger) {
          held = true; st.state = 'on';
          results.push({ ok: true, kind: 'latch', latchId: id, set: true, emitter: id, src: Object.keys(sIn.src), trace: sIn.trace.concat(id), lines: [], warn: [], mana: sIn.mana, spellCost: 0,
            title: rly ? 'Relay closed' : 'Concentration Core holding', text: rly ? 'The relay closes and stays closed, passing power on until its off pin is pulsed.' : `The Concentration Core takes over concentration and holds the circuit after it live, paying ${fmt(up)} mana per second from its power pin.`,
            outcome: supply + 1e-9 >= up || bank ? { ok: true, msg: rly ? `Closed: everything after it switches on, drawing from ${supply === Infinity ? 'an unlimited' : 'up to ' + fmt(supply) + ' mana/s of'} supply.` : `Held. Running cost ${fmt(up)} mana/s against ${supply === Infinity ? 'unlimited' : fmt(supply)} mana/s of supply.` } : { ok: false, msg: `It latches, but the power pin only supplies ${fmt(supply)} of ${fmt(up)} mana/s, so the hold drops at once.` } });
        }
        if (rel && (rel.mana > 0 || rel.kind === 'charge') && rel.trigger) {
          held = false;
          results.push({ ok: true, kind: 'latch', latchId: id, release: true, emitter: id, src: Object.keys(rel.src), trace: rel.trace.concat(id), lines: [], warn: [], mana: rel.mana, spellCost: 0,
            title: rly ? 'Relay opened' : 'Concentration released', text: rly ? 'The off pin opens the relay: everything after it loses power.' : 'The release pin clears the core: whatever it was holding switches off.', outcome: { ok: true, msg: 'Released.' } });
        }
        sources[id] = { kind: 'latch', upkeep: up, supply, bank, bankFill };
        if (!rly) { st.spell = concSpell; st.up = up; st.instances = instances; st.autoHold = !!(sIn && !sIn.trigger && (sIn.regen > 0 || sIn.kind === 'charge')); }
        if (!held) { if (st.state !== 'on') { st.state = 'off'; st.note = rly ? 'Open: press its on trigger to start' : 'Released: nothing held'; } break; }
        if (!pw) { st.state = 'fail'; st.note = rly ? 'Nothing on the in pin' : 'Nothing on the power pin to pay the running cost'; break; }
        if (up > 0) costs.push({ id, label: 'Concentration Core', rate: up });
        if (supply + 1e-9 < up) { st.state = 'fail'; st.note = `Needs ${fmt(up)} mana/s to hold; the power pin can only give ${fmt(supply)}`; break; }
        const o = sig(1, id, 'charge'); o.regen = Math.max(0, supply - up); o.src = Object.assign({}, pw.src, { [id]: 1 }); o.trace = pw.trace.slice();
        if (!rly) o.mods.held = { id, upkeep: up, supply, bank, bankFill };
        if ((ins[rly ? 'on' : 'set'] || []).some(x => x.link) || pw.link) o.link = true;
        if (rly) { const o2 = clone(pw); o2.src = Object.assign({}, pw.src, { [id]: 1 }); st.note = 'Closed'; out.out = pass(o2); break; }
        // a spell wired in behind the set pin is remembered while held
        if (concSpell) { o.spell = concSpell; o.kind = 'pulse'; o.mana = 99; o.mods.held.instances = instances; o.mods.held.each = p.mode === 'manual' ? up / Math.max(1, instances) : spellSP; }
        if (!concSpell && p.mode !== 'manual') st.warn = 'No spell behind the set pin: wire the concentration spell\'s Spell Matrix into set';
        if (concSpell && !SPELLS[concSpell].conc) st.warn = `${SPELLS[concSpell].name} isn't a concentration spell, so it doesn't need a Concentration Core`;
        if (costs.length && costs[costs.length - 1].id === id && concSpell) costs[costs.length - 1].label = `Concentration Core: ${SPELLS[concSpell].name}${instances > 1 ? ` × ${instances}` : ''}`;
        st.note = `Held · ${fmt(up)} mana/s`;
        out.out = pass(o); break;
      }
      case 'clock': {
        const s = one('in'); if (!powered(s)) break;
        if (ctx.live && !(pressed && pressed[id])) { st.state = 'off'; st.note = 'Ticking'; break; }
        const iv = +p.interval || 6; let sp = p.draw === 'auto' ? null : +p.draw;
        // find the spell after the clock to size an automatic cast
        let spellAfter = null; { const seen = new Set(), st2 = [id]; while (st2.length && !spellAfter) { const u = st2.pop(); for (const w of outW[u] || []) { const v = w.to[0]; if (seen.has(v)) continue; seen.add(v); if (isMatrix(comps[v].type)) { spellAfter = cleanParams(comps[v].type, comps[v].params).spell; break; } st2.push(v); } } }
        if (sp == null) sp = spellAfter ? tierCosts(SPELLS[spellAfter])[0] : (s.kind === 'pulse' ? s.mana : 1);
        if (!spellAfter) st.warn = 'No Spell Matrix after the clock: each tick releases unshaped mana';
        const o = clone(s); o.kind = 'pulse'; o.mana = sp; o.regen = 0; o.bank = 0; o.spell = null; o.mods = { adj: 0, clock: iv }; o.el = [];
        const rate = sp * MANA_PER_SP / iv;
        const fr = x => x < 1 ? String(+x.toFixed(3)) : fmt(x);
        costs.push({ id, label: `Cast Clock: ${spellAfter ? SPELLS[spellAfter].name : 'pulse'} every ${dur(iv)}`, rate, every: iv });
        if (s.kind === 'charge' && s.regen !== Infinity && !s.bank && (s.regen || 0) + 1e-9 < rate) { st.state = 'fail'; st.note = `Gathers ${fmt(sp)} SP every ${dur(iv)} (${fr(rate)} mana/s), but the line only gives ${fr(s.regen || 0)} mana/s`; warns.push({ id, msg: `Cast Clock (${spellAfter ? SPELLS[spellAfter].name : 'pulse'}): ${st.note}. It casts late or not at all`, issue: true }); break; }
        const demandSrc = !!s.smart || Object.keys(s.src || {}).some(k => comps[k] && ['modin', 'battery', 'grid', 'latch', 'relay'].includes(comps[k].type));
        if (s.kind === 'charge' && s.regen !== Infinity && !s.bank && !demandSrc && (!s.bleed || s.bleedSplit) && (s.regen || 0) > rate * 1.01 + 1e-9) {
          st.warn = s.bleedSplit ? `A Splitter after the Bleed Ground fixes this branch at ${fr(s.regen)} mana/s, but the clock only uses ${fr(rate)} mana/s: the extra ${fr(s.regen - rate)} mana/s turns to heat. Put a Bleed Ground on this branch, or feed the clocks from a Mana Cell`
            : `Receives ${fr(s.regen)} mana/s but only uses ${fr(rate)} mana/s: the extra ${fr(s.regen - rate)} mana/s turns to heat until it cracks. Fit a Bleed Ground before it, or feed it from a Mana Cell`;
          warns.push({ id, msg: `Cast Clock (${spellAfter ? SPELLS[spellAfter].name : 'pulse'}): ${st.warn}`, issue: true }); }
        st.note = `${fmt(sp)} SP every ${dur(iv)} = ${fmt(rate)} mana/s`;
        out.out = pass(o); break;
      }
      case 'fault': {
        const s = one('in'); if (!powered(s)) break;
        if (!ctx.damaged) { st.state = 'off'; st.note = 'No damage found: nothing to repair'; break; }
        const o = clone(s); o.mods.fault = true; st.note = 'Damage found'; out.out = pass(o); break;
      }
      case 'modin': {
        const which = p.pin || 'in';
        let s0 = ctx.moduleIn ? ctx.moduleIn[which] : null;
        if (!ctx.moduleIn) { if (which === 'link' || (which === 'port' && p.kind === 'signal')) { st.state = 'off'; st.note = which === 'link' ? 'Standalone: no link signal' : 'Standalone: no signal on this port'; break; } s0 = sig(1, id, 'charge'); s0.regen = +p.test || 100; s0.bank = 1e6; st.note = `Standalone test: ${fmt(s0.regen)} mana/s`; sources[id] = { kind: 'intake', rate: s0.regen }; }
        if (!s0) { st.state = 'off'; st.note = which === 'link' ? 'Nothing wired to the module\'s link pin' : 'The module chip is unpowered'; break; }
        let o; if (which === 'link') { o = sig(0, null, 'data'); o.data = { intent: true }; o.link = true; o.src = Object.assign({}, s0.src); }
        else { o = clone(s0); o.spell = null; o.mods = { adj: 0 }; if (ctx.moduleIn && ctx.moduleIn.link) o.link = true; }
        o.trace = []; out.out = pass(o); break;
      }
      case 'modout': { const s = one('in'); if (!s) break; modOut = clone(s); st.state = 'on'; break; }
      case 'module': {
        const sub = p.board ? (lib || []).find(b => b && (b.key === p.board || b.name === p.board)) : null;
        if (!sub) { st.state = 'fail'; st.note = p.board ? 'The board this chip runs is missing from the library' : 'Pick which module board this chip runs'; break; }
        const stackK = (ctx._stack || []).concat(board.key || board.name);
        if (sub === board || stackK.includes(sub.key || sub.name)) { st.state = 'fail'; st.note = `Module loop: "${sub.name}" ends up running itself`; warns.push({ id, msg: st.note, issue: true }); break; }
        if ((ctx._depth || 0) > 4) { st.state = 'fail'; st.note = 'Modules nested too deep'; break; }
        const sPow = one('in'), sLink = one('link');
        if (!powered(sPow)) { st.state = 'off'; st.note = 'Unpowered'; break; }
        const subCtx = Object.assign({}, ctx, { _depth: (ctx._depth || 0) + 1, _stack: stackK, moduleIn: { in: sPow, link: sLink }, live: null });
        if (sLink) { sPow.__l = 1; }
        const r = run(sub, {}, subCtx, lib);
        const total = r.costs.reduce((a, x) => a + x.rate, 0);
        const supply = sPow.kind === 'charge' ? sPow.regen : sPow.mana * MANA_PER_SP;
        sources[id] = { kind: 'module', name: sub.name, cost: total, supply };
        costs.push({ id, label: sub.name, rate: total, items: r.costs, module: true });
        modules.push({ id, name: sub.name, cost: total, supply, linked: !!sLink, out: !!r.modOut, results: r.results.length });
        if (supply + 1e-9 < total) { st.state = 'fail'; st.note = `Needs ${fmt(total)} mana/s, but only ${fmt(supply)} is supplied, so it is underpowered`; results.push({ ok: false, title: `${sub.name} is underpowered`, fail: st.note, emitter: id, src: Object.keys(sPow.src), trace: [] }); break; }
        for (const x of r.results) results.push(Object.assign({}, x, { emitter: id, module: sub.name, title: x.title, src: Object.keys(sPow.src), trace: (sPow.trace || []).concat(id) }));
        st.state = 'on'; st.note = `Running · ${fmt(total)} mana/s`;
        if (r.modOut) { const o = clone(r.modOut); o.src = Object.assign({}, sPow.src); o.trace = (sPow.trace || []).concat(id); out.out = pass(o); }
        break;
      }
      case 'battery': {
        const s = one('in'); if (!powered(s)) break;
        let fill = 0, coreSP = 0; for (const x of ins.in) { if (x.kind === 'charge') fill += x.regen; else if (x.stored) coreSP += x.stored; }
        const o = clone(s); o.kind = 'charge'; o.mana = 1; o.regen = +p.flow; o.stored = 0; o.bank = +p.cap + coreSP; o.bankFill = fill; o.src = Object.assign({}, s.src, { [id]: 1 });
        if (ctx.live && ctx.live.store && ctx.live.store[id] != null) o.bank = Math.max(1e-6, ctx.live.store[id] / MANA_PER_SP);
        { const ess = { el: [], mods: {} }; inheritEssence(id, ess);
          if (ess.attune) { st.attunedCell = ess.attune; fill *= 1 - CELL_ATT_LOSS; o.bankFill = fill;
            st.warn = `Holds ${ess.attune} mana, which is unstable in storage: half of what comes in turns to heat, and what it holds drains away at ${CELL_ATT_DRAIN} mana/s as heat. A Cryo Lock cannot hold a Mana Cell`; } }
        sources[id] = { kind: 'battery', cap: +p.cap, flow: +p.flow, fill };
        if (!fill && !coreSP) { st.state = 'fail'; st.note = 'Nothing charges this cell'; break; }
        out.out = pass(o); break;
      }
      case 'heatsensor': {
        const net = coolNet(id), lim = +p.at; let hi = 0, hot;
        if (ctx.live && ctx.live.heat) { for (const t of net.targets) hi = Math.max(hi, ctx.live.heat[t.id] || 0); hot = hi + 1e-9 >= lim; }
        else hot = !!(ctx.hot && ctx.hot[id]);
        if (!net.targets.length) st.warn = 'Not attached: wire a Cooling Junction or Active Cooler output into its probe pin, on the same cooling line as the parts to watch';
        if (hot) { out.hot = pass(sig(0, id, 'logic')); st.note = ctx.live && ctx.live.heat ? `Hot: ${Math.round(hi)} heat (signals at ${lim})` : `Treated as hot (set under Situation): signals at ${lim} heat`; }
        else { st.state = 'off'; st.note = ctx.live && ctx.live.heat ? `Cool: ${Math.round(hi)} heat, signals at ${lim}` : `Signals when a part on its cooling line reaches ${lim} heat`; }
        break;
      }
      case 'delay': { const s = one('in'); if (!powered(s)) break; const w = +p.wait; const o = clone(s); o.delay = (s.delay || 0) + w;
        o.notes = (s.notes || []).concat(`Delayed: goes off ${w % 6 === 0 && w < 60 ? (w / 6) + ' round' + (w === 6 ? '' : 's') : dur(w)} after activation.`);
        out.out = pass(o); st.note = `Passes it on ${dur(w)} later`; break; }
      case 'counter': {
        const s = one('in'), r = one('reset'), N = +p.every;
        if (powered(r)) { st.state = 'off'; st.reset = true; st.note = 'Reset: the count starts again'; break; }
        if (!powered(s)) break; st.counted = true;
        const n = ctx.live && ctx.live.counts ? (ctx.live.counts[id] || 0) : null;
        if (n == null) { const o = clone(s); o.notes = (s.notes || []).concat(`Counter: only every ${ORD[N] || N + 'th'} activation gets through (this shows that one).`); out.out = pass(o); st.note = `Lets through every ${ORD[N] || N} activation`; break; }
        const k = (n % N) + 1;
        if (k === N) { out.out = pass(clone(s)); st.note = `Activation ${k} of ${N}: lets it through`; } else { st.state = 'off'; st.note = `Activation ${k} of ${N}: holds it back`; }
        break;
      }
      case 'sequencer': {
        const s = one('in'), r = one('reset'), outs = pinsOf(c).outs, n = outs.length;
        if (powered(r)) { st.state = 'off'; st.reset = true; st.note = 'Reset: the next activation goes to a'; break; }
        if (!powered(s)) break; st.counted = true;
        const k = ((ctx.live && ctx.live.seq ? ctx.live.seq[id] : 0) || 0) % n;
        const o = clone(s); o.notes = (s.notes || []).concat(`Sequencer: step ${k + 1} of ${n} (output ${outs[k]}); the next activation goes to ${outs[(k + 1) % n]}.`);
        out[outs[k]] = pass(o); st.note = `Step ${k + 1} of ${n}: out through ${outs[k]}`; break;
      }
      case 'breaker': {
        const s = one('in'); if (!powered(s)) break; const rs = dur(+p.reset);
        if (ctx.live && ctx.live.tripped && ctx.live.tripped[id]) { st.state = 'off'; st.note = `Tripped: resets ${rs} after it tripped`; break; }
        if (s.kind === 'data') { out.out = pass(clone(s)); break; }
        const line = s.kind === 'charge' ? s.regen : 0;
        if (s.kind === 'pulse' && s.mana > +p.pulse + 1e-9) { st.state = 'off'; st.tripped = true; st.note = `Tripped: the ${fmt(s.mana)} SP pulse is over its ${p.pulse} SP limit. Nothing is damaged; it resets after ${rs}`; break; }
        if (s.kind === 'charge' && line > +p.line + 1e-9) { st.state = 'off'; st.tripped = true; st.note = `Tripped: the line carries ${line === Infinity ? 'unlimited' : fmt(line)} mana/s, over its ${p.line} mana/s limit. It resets after ${rs}, then trips again while the line stays this strong`; st.warn = st.note; break; }
        out.out = pass(clone(s)); st.note = 'Closed: within its limits'; break;
      }
      case 'smartsplit': {
        const s = one('in'); if (!powered(s)) break;
        if (s.kind === 'data') { st.state = 'fail'; st.note = 'Carries ID data, not mana'; break; }
        const net = coolNet(id), pool = coolPool(net);
        if (s.kind === 'charge') {
          const a = clone(s), b = clone(s); a.smart = b.smart = true;
          if (p.mode === 'a') b.notes = (s.notes || []).concat('Smart Splitter: this branch only gets what branch a leaves.');
          out.a = pass(a); out.b = pass(b);
          const heat = s.regen === Infinity ? Infinity : SMART_HEAT * (s.regen || 0);
          st.note = (p.mode === 'a' ? 'Feeds a first, the rest to b' : 'Shares the line by what each branch needs') + (heat > 0 && heat !== Infinity ? `; up to ${fr3(heat)} heat/s while routing` : '');
          if (heat === Infinity) { st.state = 'fail'; st.note = 'A Grid Tap gives it no limit to route, so the heat cracks it: feed it a measured line'; warns.push({ id, msg: `Smart Splitter: ${st.note}`, issue: true }); break; }
          if (heat > 1e-9 && pool + 1e-9 < heat) { st.warn = pool > 0 ? `Makes up to ${fr3(heat)} heat/s but its cooling only removes ${fmt(pool)}/s: cracks in about ${dur(CRACK_AT / (heat - pool))} at full flow` : `Makes up to ${fr3(heat)} heat/s at full flow and nothing cools it: cracks in about ${dur(CRACK_AT / heat)}. Wire an Active Cooler to its cool pin`; warns.push({ id, msg: `Smart Splitter: ${st.warn}`, issue: pool <= 0 && heat >= 0.5 }); }
        } else {
          if (p.mode === 'a') { out.a = pass(clone(s)); st.note = 'A pulse goes to a'; }
          else { out.a = pass(scale(s, 0.5)); out.b = pass(scale(s, 0.5)); st.note = 'A pulse is shared evenly'; }
          st.note += `; each pulse makes ${fmt(SMART_HEAT * s.mana * MANA_PER_SP)} heat`;
        }
        break;
      }
      case 'cryolock': {
        const s = one('in'), net = coolNet(id), cells = net.targets.filter(t => t.type === 'ccell');
        if (!cells.length) st.warn = 'Not attached: wire its lock pin to a Charge Cell\'s cool pin, or into a Cooling Junction that reaches the cells';
        if (!powered(s) || s.kind === 'data') { st.state = 'off'; st.note = 'No frozen mana: it needs a steady line from a Venting System'; break; }
        if (s.attune !== 'frozen') { st.state = 'fail'; st.note = `Runs only on frozen mana, from a Venting System${s.attune ? `: ${s.attune} mana does nothing here` : ''}`; warns.push({ id, msg: `Cryo Lock: ${st.note}`, issue: true }); break; }
        if (s.kind !== 'charge') { st.state = 'fail'; st.note = `Needs a steady line of frozen mana (${CRYO_DRAW} mana/s), not a pulse`; warns.push({ id, msg: `Cryo Lock: ${st.note}`, issue: true }); break; }
        const supply = s.regen === Infinity ? Infinity : (s.regen || 0);
        if (supply + 1e-9 < CRYO_DRAW && !(s.bank > 0)) { st.state = 'fail'; st.note = `Needs ${CRYO_DRAW} mana/s of frozen mana, but the line only supplies ${fr3(supply)} mana/s`; warns.push({ id, msg: `Cryo Lock: ${st.note}`, issue: true }); break; }
        costs.push({ id, label: 'Cryo Lock', rate: CRYO_DRAW });
        st.note = `Holds the attuned charges in ${cells.length} Charge Cell${cells.length === 1 ? '' : 's'} steady · ${CRYO_DRAW} mana/s`; break;
      }
      case 'warmsup': case 'coolsup': {
        const s = one('in'); if (!powered(s)) break; const warm = c.type === 'warmsup', want = warm ? 'heated' : 'frozen', nm = COMP[c.type].name;
        if (s.kind === 'data') { st.state = 'fail'; st.note = 'Carries ID data, not mana'; break; }
        if (s.attune && s.attune !== want) { st.state = 'fail'; st.note = `${s.attune[0].toUpperCase() + s.attune.slice(1)} mana can't run it: it takes ${want} or plain mana`; warns.push({ id, msg: `${nm}: ${st.note}`, issue: true }); break; }
        const draw = s.attune ? SUPPORT_DRAW.attuned : SUPPORT_DRAW.plain;
        if (s.kind !== 'charge') { st.state = 'fail'; st.note = `Draws ${draw} mana/s while it runs, so it needs a steady line (a crystal, cell or relay), not a pulse`; warns.push({ id, msg: `${nm}: ${st.note}`, issue: true }); break; }
        const supply = s.regen === Infinity ? Infinity : (s.regen || 0);
        if (supply + 1e-9 < draw && !(s.bank > 0)) { st.state = 'fail'; st.note = `Needs ${draw} mana/s, but the line only supplies ${fr3(supply)} mana/s`; warns.push({ id, msg: `${nm}: ${st.note}`, issue: true }); break; }
        costs.push({ id, label: `${nm} (${s.attune || 'plain'} mana)`, rate: draw });
        results.push({ ok: true, kind: 'support', emitter: id, src: Object.keys(s.src), trace: s.trace.concat(id), warn: [], spellCost: 0, mana: 0,
          lines: [`Runs on ${s.attune ? want : 'plain'} mana at ${draw} mana/s${s.attune ? '' : ` (${want} mana would cost a third as much)`}.`],
          title: nm, text: warm ? 'Keeps the wearer warm while it runs: they are comfortable in extreme cold, down to arctic conditions, and automatically succeed on saving throws against extreme cold.' : 'Keeps the wearer cool while it runs: they are comfortable in extreme heat, such as deserts and volcanic ground, and automatically succeed on saving throws against extreme heat.',
          outcome: { ok: true, msg: 'Active while powered.' } });
        st.note = `${s.attune ? want[0].toUpperCase() + want.slice(1) : 'Plain'} mana · ${draw} mana/s`; break;
      }
      case 'drune': {
        const s = one('in'); if (!powered(s) || s.kind === 'data') break;
        if (s.attune) { st.state = 'fail'; st.note = `${s.attune[0].toUpperCase() + s.attune.slice(1)} mana only feeds the draconic system runes (it can only feed a ${ATT_OUT[s.attune]})`; warns.push({ id, msg: `Damage Rune: ${st.note}`, issue: true }); break; }
        if (s.spell && !(SPELLS[s.spell] && SPELLS[s.spell].projectile)) { st.state = 'fail'; st.note = `${SPELLS[s.spell] ? SPELLS[s.spell].name : 'That spell'} can't be used as a projectile`; break; }
        const o = clone(s); if (o.kind === 'charge') { o.kind = 'pulse'; o.mana = 1; } o.projectile = !!s.spell; o.spell = 'drune'; o.rdtype = p.dtype;
        st.note = `${p.dtype[0].toUpperCase() + p.dtype.slice(1)}: 1d6 per ${s.charges ? 'charge' : 'SP'}`; out.out = pass(o); break;
      }
      case 'tlock': {
        const s = one('in'), t = one('target'); if (!powered(s)) break;
        if (!t || !t.data || !t.data.sense) { st.state = 'off'; st.note = 'No target on its target pin, so it holds the spell'; break; }
        const x = t.data.sense, o = clone(s); o.lockTarget = x; o.data = Object.assign({}, t.data); o.hops = (t.hops || []).slice();
        st.note = `Locked on ${senseDesc(x)}`; out.out = pass(o); break;
      }
      case 'psensor': case 'csensor': case 'ssensor': {
        const s = one('in'), sp = one('spell');
        const bySpell = !!(sp && powered(sp) && sp.spell && SPELLS[sp.spell]);
        if (!powered(s) && !bySpell) break;
        const heat = c.type === 'psensor' ? 5 : c.type === 'csensor' ? 10 + 5 * (SENSE_STEP[+p.range] || 0) : 15, rng = +p.range;
        if (powered(s)) { st.scanned = true; st.scanHeat = heat; if (s.kind === 'charge') st.steady = true; }
        const look = ctx.sense && ctx.sense[id];
        let found = null;
        if (powered(s) && look) {
          if (c.type === 'psensor') { if (look.mat && look.mat !== 'none') found = { kind: look.kind === 'creature' ? 'creature' : 'object', mat: look.mat, size: SIZES.includes(look.size) ? look.size : 'Medium', dist: Math.min(look.dist != null && isFinite(+look.dist) ? Math.max(0, +look.dist) : 20, rng) }; }
          else if (look.found) found = { kind: c.type === 'ssensor' ? 'creature' : 'object', mat: p.mat, size: SIZES.includes(look.size) ? look.size : 'Medium', dist: Math.min(look.dist != null && isFinite(+look.dist) ? Math.max(0, +look.dist) : 20, rng) };
        }
        const net = coolNet(id), pool = coolPool(net);
        const heatNote = powered(s) ? ` · ${heat} heat per scan${st.steady ? ' (one scan a round on a steady line)' : ''}` : '';
        if (powered(s) && !pool) st.warn = st.steady ? `Scans every round on a steady line: ${heat} heat a round with nothing cooling it, so it cracks in about ${Math.ceil(CRACK_AT / heat)} rounds` : `Each scan makes ${heat} heat and nothing cools it: it cracks after ${Math.ceil(CRACK_AT / heat)} scans. Wire an Active Cooler to its cool pin`;
        if (!found && !bySpell) { st.state = 'off'; st.note = (powered(s) ? 'Scanned: nothing found' : 'Idle') + (look ? '' : ' (set what it finds under Situation)') + heatNote; break; }
        const o = clone(powered(s) ? s : sp); if (powered(s) && bySpell) Object.assign(o.src, sp.src); o.spell = null;
        o.data = { sense: Object.assign({ sensor: c.type, bySight: !!found, bySpell, spell: bySpell ? SPELLS[sp.spell].name : null }, found || { kind: 'unknown' }) };
        st.note = (found ? `Found ${senseDesc(o.data.sense)}` : 'Nothing by its own scan') + (bySpell ? `; ${SPELLS[sp.spell].name} reports a find` : '') + heatNote;
        out.found = pass(o); break;
      }
      case 'phial': {
        const s = one('in'); if (!powered(s)) break; const draw = PHIAL_DRAW[+p.score] || 0.1;
        if (s.kind === 'data') { st.state = 'fail'; st.note = 'Carries ID data, not mana: a Phial needs a steady supply of mana'; break; }
        if (s.kind !== 'charge') { st.state = 'fail'; st.note = `A Phial draws ${draw} mana/s continuously, so it needs a steady line (a crystal, cell or relay), not a pulse`; warns.push({ id, msg: `${STAT_NAME[p.stat]} Phial: ${st.note}`, issue: true }); break; }
        const supply = s.regen === Infinity ? Infinity : (s.regen || 0);
        if (supply + 1e-9 < draw && !(s.bank > 0)) { st.state = 'fail'; st.note = `Needs ${draw} mana/s, but the line only supplies ${supply < 1 ? +supply.toFixed(3) : fmt(supply)} mana/s`; warns.push({ id, msg: `${STAT_NAME[p.stat]} Phial: ${st.note}`, issue: true }); break; }
        const o = clone(s); if (o.regen !== Infinity) o.regen = Math.max(0, supply - draw); o.stat = { stat: p.stat, score: +p.score };
        costs.push({ id, label: `${STAT_NAME[p.stat]} Phial (${p.score})`, rate: draw });
        st.note = `${STAT_NAME[p.stat]} ${p.score} · draws ${draw} mana/s` + (supply + 1e-9 < draw ? ' (running down the cell)' : ''); out.out = pass(o); break;
      }
      case 'concussion': {
        const s = one('in'); if (!powered(s) || s.kind === 'data') break;
        if (s.attune && !ATT_RUNES[s.attune].includes('concussion')) { st.state = 'fail'; st.note = `${s.attune[0].toUpperCase() + s.attune.slice(1)} mana can't power a ${COMP['concussion'].name}: it can only feed a ${ATT_OUT[s.attune]}`; warns.push({ id, msg: st.note, issue: true }); break; }
        if (s.spell) { st.state = 'fail'; st.note = 'Line already carries a spell pattern'; break; }
        if (!s.charges) { st.state = 'fail'; st.note = 'No stored charge reaches the rune (wire a Charge Slot into it)'; break; }
        const o = clone(s); o.spell = 'concussion'; out.out = pass(o); break;
      }
      case 'grid': { const s = sig(1, id, 'charge'); s.regen = Infinity; s.bank = 0; sources[id] = { kind: 'grid' }; out.out = pass(s); break; }
      case 'core': { let left = coreSP(p); if (ctx.live && ctx.live.store && ctx.live.store[id] != null) left = ctx.live.store[id] / MANA_PER_SP; if (left < 0.01) { st.state = 'fail'; st.note = 'Core is spent'; break; } const s = sig(Math.min(+p.pulse, left), id, 'pulse'); s.stored = left; if (p.el !== 'none') s.el.push(p.el); sources[id] = { kind: 'core', stored: coreSP(p), pulse: +p.pulse }; out.out = pass(s); break; }
      case 'wielder': { const s = sig(+p.spend, id, 'pulse'); sources[id] = { kind: 'wielder', spend: +p.spend }; out.out = pass(s); break; }
      case 'cap': {
        const s = one('in'); if (!powered(s)) break;
        const C = +p.size; let regen = 0, stored = 0, bank = 0, bankFill = 0;
        for (const x of ins.in) { if (x.kind === 'charge') { regen += x.regen; if (x.bank) { bank += x.bank; bankFill += x.bankFill || 0; } } else if (x.stored) stored += x.stored; else regen += x.mana * MANA_PER_SP; }
        const o = clone(s); o.kind = 'pulse'; o.mana = C; o.regen = 0; o.stored = 0; o.bank = 0; o.src = { [id]: 1 }; o.diode = false;
        sources[id] = { kind: 'cap', size: C, rate: regen, stored, bank, bankFill, feeds: Object.keys(s.src) };
        if (!regen && !stored) { st.state = 'fail'; st.note = 'Nothing charges this capacitor'; break; }
        if (ctx.live && ctx.live.store && ctx.live.store[id] != null) {
          const have = Math.min(C, ctx.live.store[id] / MANA_PER_SP);
          if (have < 0.01) { st.state = 'fail'; st.note = 'Capacitor is empty: still charging'; break; }
          o.mana = have; if (have < C - 0.01) st.warn = `Only ${fmt(have)} of ${C} SP charged`;
        }
        out.out = pass(o); break;
      }
      case 'ccell': {
        const C = +p.size; let full = true, known = false;
        if (ctx.live && ctx.live.store && ctx.live.store[id] != null) { full = ctx.live.store[id] >= C * MANA_PER_SP - 1e-6; known = true; }
        else if (ctx.charges != null && ctx.charges !== '') { full = chainIdx(id) < +ctx.charges; known = true; }
        sources[id] = { kind: 'slot', size: C, max: 1, charges: full ? 1 : 0 };
        { const ess = { el: [], mods: {} }; inheritEssence(id, ess);
          if (ess.attune) { const locked = coolNet(id).locks.some(l => lockReady(l.id));
            if (locked) st.locked = ess.attune; else { st.unstable = ess.attune; st.warn = `Holds ${ess.attune} mana, which is unstable: a stored charge leaks away ${dur(UNSTABLE_AFTER)} after the cell fills. A Cryo Lock on its cool line holds it`; } } }
        const sIn = one('in');
        if (sIn && sIn.kind === 'pulse' && sIn.mana > 0) {
          const ovf = (outW[id] || []).some(w => w.from[1] === 'overflow');
          if (known && full && ovf) { out.overflow = pass(clone(sIn)); st.note = 'Full: the incoming charge passes on through overflow'; }
          else { const over = known && full;
            results.push({ ok: true, kind: 'slot', emitter: id, slotId: id, add: sIn.mana, src: Object.keys(sIn.src), trace: sIn.trace.concat(id), lines: [], warn: [], spellCost: 0, mana: sIn.mana,
              title: over ? 'Charge overflow' : sIn.mana + 1e-9 < C ? `Partial charge: ${fmt(sIn.mana)} of ${C} SP` : 'Charge stored',
              text: `Pushes ${fmt(sIn.mana)} SP into a Charge Cell (${C} SP).`,
              outcome: over ? { ok: false, msg: `Every cell in the chain is full: the extra ${fmt(sIn.mana * MANA_PER_SP)} mana turns to heat.` } : { ok: true, msg: ovf ? 'Stored; once full, later charges pass on through overflow.' : 'Stored.' } });
            if (sIn.mana + 1e-9 < C) results[results.length - 1].warn.push(`Only ${fmt(sIn.mana)} SP arrived; a full charge is ${C} SP.`);
            st.state = 'on'; }
        }
        if (full) { const fs = sig(0, id, 'logic'); out.full = pass(fs);
          const o = sig(C, id, 'pulse'); o.charges = 1; o.chargeSize = C; o.chargeFrom = { [id]: 1 }; o.trace = (sIn ? sIn.trace.slice() : []); inheritEssence(id, o); out.out = pass(o); if (!st.note) st.note = 'Holds a charge'; }
        else if (st.state !== 'on') { st.state = 'off'; st.note = 'Empty'; }
        break;
      }
      case 'slot': {
        const C = +p.size, M = Math.max(1, +p.max), capSP = C * M;
        let have = capSP;
        if (ctx.live && ctx.live.store && ctx.live.store[id] != null) have = ctx.live.store[id] / MANA_PER_SP;
        else if (ctx.charges != null && ctx.charges !== '') have = Math.min(M, +ctx.charges) * C;
        const n = Math.floor(have / C + 1e-9);
        sources[id] = { kind: 'slot', size: C, max: M, charges: n };
        const sIn = one('in');
        if (sIn && sIn.kind === 'pulse' && sIn.mana > 0) {
          const known = (ctx.live && ctx.live.store && ctx.live.store[id] != null) || (ctx.charges != null && ctx.charges !== '');
          const full = known && n >= M;
          results.push({ ok: true, kind: 'slot', emitter: id, slotId: id, add: sIn.mana, src: Object.keys(sIn.src), trace: sIn.trace.concat(id), lines: [], warn: [],
            title: full ? 'Charge overflow' : !known ? 'Charge stored' : sIn.mana + 1e-9 < C ? `Partial charge: ${fmt(sIn.mana)} of ${C} SP` : `Charge ${Math.min(M, Math.floor((have + sIn.mana) / C + 1e-9))} of ${M} stored`, spellCost: 0, mana: sIn.mana,
            text: `Pushes ${fmt(sIn.mana)} SP into the charge slot as one charge (it holds ${M} charges of ${C} SP).`,
            outcome: full ? { ok: false, msg: `The slot is already at ${M} charges: the extra ${fmt(sIn.mana * MANA_PER_SP)} mana turns to heat.` } : known ? { ok: true, msg: `${Math.min(M, Math.floor((have + sIn.mana) / C + 1e-9))} of ${M} full charges ready${sIn.mana + 1e-9 < C ? ' (the capacitor had not refilled)' : ''}.` } : { ok: true, msg: `Adds one charge. The slot holds up to ${M}; a charge past ${M} overheats it.` } });
          if (sIn.mana + 1e-9 < C) results[results.length - 1].warn.push(`Only ${fmt(sIn.mana)} SP arrived; a full charge is ${C} SP. Wait for the capacitor to refill.`);
          st.state = 'on';
        }
        if (n < 1) { if (st.state !== 'on') { st.state = 'off'; st.note = 'No charges stored'; } break; }
        const o = sig(n * C, id, 'pulse'); o.charges = n; o.chargeSize = C; o.chargeFrom = { [id]: n }; o.trace = (sIn ? sIn.trace.slice() : []);
        inheritEssence(id, o);
        out.out = pass(o); break;
      }
      case 'discharge': case 'frostrune': case 'flamerune': {
        const s = one('in'); if (!powered(s) || s.kind === 'data') break;
        if (s.attune && !ATT_RUNES[s.attune].includes(c.type)) { st.state = 'fail'; st.note = `${s.attune[0].toUpperCase() + s.attune.slice(1)} mana can't power a ${COMP[c.type].name}: it can only feed a ${ATT_OUT[s.attune]}`; warns.push({ id, msg: st.note, issue: true }); break; }
        if (s.spell && !(SPELLS[s.spell] && SPELLS[s.spell].projectile)) { st.state = 'fail'; st.note = `${SPELLS[s.spell].name} can't be used as a projectile`; break; }
        if (!s.charges) { st.state = 'fail'; st.note = 'No stored charge reaches the rune (wire a Charge Slot into it)'; break; }
        if (c.type === 'discharge' && s.attune !== 'charged') { st.state = 'fail'; st.note = 'A Discharge Rune only takes charged mana (fill its Charge Slot through a Discharge System)'; warns.push({ id, msg: st.note, issue: true }); break; }
        const o = clone(s); if (o.kind === 'charge') { o.kind = 'pulse'; o.mana = 1; } o.projectile = !!s.spell; o.spell = RUNE_SPELL[c.type];
        if (c.type !== 'discharge' && s.attune !== ATTUNE[c.type === 'frostrune' ? 'venting' : 'ignition']) { st.state = 'fail'; st.note = `A ${COMP[c.type].name} only takes ${c.type === 'frostrune' ? 'frozen' : 'heated'} mana (charge its slot through ${c.type === 'frostrune' ? 'a Venting' : 'an Ignition'} System)`; warns.push({ id, msg: st.note, issue: true }); break; }
        if (!o.projectile) st.warn = 'No projectile: nothing for the charge to throw';
        out.out = pass(o); break;
      }
      case 'splitter': { const s = one('in'); if (!powered(s)) break; const r = p.ratio / 100; const sa = scale(s, r), sb = scale(s, 1 - r); if (s.bleed) sa.bleedSplit = sb.bleedSplit = true; out.a = pass(sa); out.b = pass(sb); break; }
      case 'merger': case 'or': { const r = combine([...(ins.a || []), ...(ins.b || [])]); if (r.warn) { st.warn = r.warn; warns.push({ id, msg: r.warn }); } if (r.fail) { st.state = 'fail'; st.note = r.fail; break; } if (powered(r.sig)) out.out = pass(r.sig); break; }
      case 'and': { const a = one('a'), b = one('b'); if (powered(a) && powered(b)) { const r = combine([a, b]); if (a.kind === 'logic' && b.kind === 'logic') st.note = 'Both inputs live: signal out'; if (r.warn) { st.warn = r.warn; warns.push({ id, msg: r.warn }); } out.out = pass(r.sig); } else if (powered(a) || powered(b)) { st.state = 'off'; st.note = `Only input ${powered(a) ? 'a' : 'b'} is live; input ${powered(a) ? 'b' : 'a'} has nothing, so the gate stays shut`; } break; }
      case 'xor': { const a = one('a'), b = one('b'), pa = powered(a), pb = powered(b);
        if (pa && pb) { st.state = 'off'; st.note = 'Both inputs are live, so the XOR gate holds the line shut'; break; }
        if (pa || pb) { out.out = pass(clone(pa ? a : b)); st.note = `Only input ${pa ? 'a' : 'b'} is live: passes`; } break; }
      case 'nand': case 'nor': { const s = one('in'), a = one('a'), b = one('b'); if (!powered(s)) { if (powered(a) || powered(b)) { st.state = 'off'; st.note = 'No power on the in pin: a and b only control the gate, they don\'t power it'; } break; }
        const shut = c.type === 'nand' ? (powered(a) && powered(b)) : (powered(a) || powered(b));
        if (shut) { st.state = 'off'; st.note = c.type === 'nand' ? 'Both control pins are live, so the line is held shut' : `Control pin ${powered(a) ? 'a' : 'b'} is live, so the line is held shut`; break; }
        out.out = pass(s); break; }
      case 'not': { const s = one('in'), k = one('ctrl'); if (!powered(s)) break; if (powered(k)) { st.state = 'off'; st.note = 'Control line is live, so the line is held shut'; break; } out.out = pass(s); break; }
      case 'diode': { const s = one('in'); if (!powered(s)) break; const o = clone(s); o.diode = true; out.out = pass(o); break; }
      case 'regulator': { const s = one('in'); if (!powered(s)) break; const o = clone(s); o.cap = o.cap == null ? +p.max : Math.min(o.cap, +p.max); out.out = pass(o); break; }
      case 'resistor': { const s = one('in'); if (!powered(s)) break; const o = clone(s); if (o.kind !== 'data') o.mana = Math.max(0, (o.kind === 'charge' ? 1 : o.mana) - p.drop); if (o.kind === 'charge') o.kind = 'pulse'; if (o.mana <= 0) { st.state = 'off'; st.note = 'Dampened to nothing'; break; } out.out = pass(o); break; }
      case 'fuse': { const s = one('in'); if (!powered(s)) break; if (s.kind === 'pulse' && s.mana > +p.rating) { st.state = 'fail'; st.note = `Blown: ${fmt(s.mana)} SP is over its ${p.rating} rating (protecting the parts after it)`; break; } out.out = pass(clone(s)); break; }
      case 'bleed': { const s = one('in'); if (!powered(s)) break; const o = clone(s); o.bleed = true; out.out = pass(o); break; }
      case 'finger': { if (ctx.fingers && ctx.fingers[id]) { const o = sig(0, id, 'logic'); out.out = pass(o); st.note = 'Held'; } else { st.state = 'off'; st.note = 'Not held'; } break; }
      case 'enable': { const s = one('in'), en = one('en'); if (!powered(s)) break; if (!powered(en)) { st.state = 'off'; st.note = 'Shut: no signal on its en pin'; break; } const o = clone(s); out.out = pass(o); st.note = 'Open: en is live'; break; }
      case 'sigswitch': { if (!pressed || !pressed[id]) { st.state = 'off'; st.note = 'Not activated'; break; } const o = sig(0, id, 'logic'); o.trigger = p.trigger; out.out = pass(o); st.note = 'Sends a signal'; break; }
      case 'switch': case 'smarttrig': {
        const s = one('in'); if (!powered(s)) break; if (!pressed || !pressed[id]) { st.state = 'off'; st.note = 'Not activated'; break; }
        const o = clone(s); o.trigger = p.trigger;
        const lim = p.limit && p.limit !== 'all' ? +p.limit : 0;
        if (lim) {
          let avail = s.kind === 'charge' ? (s.bank || 0) : s.mana;
          if (s.kind === 'charge' && !s.bank && s.regen === Infinity) avail = lim;
          if (ctx.live && ctx.live.store) for (const sid of Object.keys(s.src)) if (sources[sid] && (sources[sid].kind === 'battery' || sources[sid].kind === 'cap') && ctx.live.store[sid] != null) avail = Math.min(avail, ctx.live.store[sid] / MANA_PER_SP);
          if (avail + 1e-9 < lim) { if (avail < 0.01) { st.state = 'fail'; st.note = 'Nothing stored behind this trigger to let through'; break; } }
          o.kind = 'pulse'; o.mana = Math.min(lim, avail); o.regen = 0; o.bank = 0;
          for (const sid of Object.keys(s.src)) metered[sid] = (metered[sid] || 0) + o.mana;
          st.note = `Let ${fmt(o.mana)} SP through`;
        }
        out.out = pass(o); break;
      }
      case 'lock': { const s = one('in'); if (!powered(s)) break; if (!ctx.bonded) { st.state = 'fail'; st.note = 'Signature does not match the bonded owner, so it stays locked'; break; } out.out = pass(clone(s)); break; }
      case 'matrix': case 'cmatrix': {
        const s = one('in'); if (!powered(s)) break;
        if (s.kind === 'data') { st.state = 'fail'; st.note = 'Carries ID data, not mana: a Spell Matrix needs mana to shape'; warns.push({ id, msg: `${SPELLS[p.spell] ? SPELLS[p.spell].name : 'Spell'} matrix: ${st.note}`, issue: true }); break; }
        if (!s.trigger && !(s.mods && (s.mods.held || s.mods.clock)) && !(outW[id] || []).some(w => w.to[1] === 'set')) {
          const kinds = Object.keys(s.src || {}).map(k => sources[k] && sources[k].kind);
          if (kinds.includes('wielder')) { st.state = 'fail'; st.note = 'A Manual Intake only gives mana when the wielder chooses to cast: put a Trigger Rune between them'; warns.push({ id, msg: `${SPELLS[p.spell] ? SPELLS[p.spell].name : 'Spell'} matrix: ${st.note}`, issue: true }); break; }
          if (kinds.includes('core') && s.kind !== 'charge') { st.state = 'fail'; st.note = 'Nothing tells the monster core when to spend its charge: put a Trigger Rune or Cast Clock before the matrix'; warns.push({ id, msg: `${SPELLS[p.spell] ? SPELLS[p.spell].name : 'Spell'} matrix: ${st.note}`, issue: true }); break; }
        }
        if (s.kind === 'charge' && !s.trigger && !(s.mods && (s.mods.held || s.mods.clock)) && !(outW[id] || []).some(w => w.to[1] === 'set')) {
          const heat = (s.regen === Infinity ? 1e6 : (s.regen || 0));
          st.state = 'fail';
          st.note = `Overloading: a steady line with no trigger, Cast Clock or Concentration Core pours straight into the matrix. A spell only forms from a pulse, so nothing is cast and the flow turns to heat` + (heat > 0 ? `; it cracks in about ${dur(Math.max(1, CRACK_AT / heat))}` : '');
          warns.push({ id, msg: `${SPELLS[p.spell].name} matrix is on a steady line and overloads: put a Trigger Rune, Cast Clock or Concentration Core in front of it`, issue: true });
          break;
        }
        if (s.spell) { st.state = 'fail'; st.note = `Already carrying ${SPELLS[s.spell].name}; two matrices in a row clash`; break; }
        if (s.attune && !ATT_SPELLS[s.attune].includes(SPELLS[p.spell].dtype)) { st.state = 'fail'; st.note = `${s.attune[0].toUpperCase() + s.attune.slice(1)} mana can't shape a spell: it can only feed a ${ATT_OUT[s.attune]}`; warns.push({ id, msg: `${SPELLS[p.spell].name} matrix: ${st.note}`, issue: true }); break; }
        const o = clone(s); if (o.kind === 'charge') { o.kind = 'pulse'; o.mana = instantSP(s); o.instant = true; } o.spell = p.spell; if (c.type === 'cmatrix' && SPELLS[p.spell] && SPELLS[p.spell].cscale) o.ctier = Math.max(0, Math.min(3, +p.ctier || 0)); out.out = pass(o); break;
      }
      case 'organ': case 'venting': case 'ignition': {
        const s = one('in'); if (!powered(s)) break; const att = ATTUNE[c.type], mult = QMULT[p.quality] || 8;
        if (s.kind === 'data') { st.state = 'fail'; st.note = 'Carries ID data, not mana: nothing to amplify'; break; }
        if (s.spell) { st.state = 'fail'; st.note = `${/^[AEIOU]/.test(COMP[c.type].name) ? 'An' : 'A'} ${COMP[c.type].name} amplifies raw mana: put it before the Spell Matrix, not after`; warns.push({ id, msg: st.note, issue: true }); break; }
        if (s.attune && s.attune !== att) { st.state = 'fail'; st.note = `Already ${s.attune} mana: a second dragon system of another kind can't re-attune it`; break; }
        const o = clone(s); o.attune = att; if (!o.el.includes(ATT_EL[att])) o.el.push(ATT_EL[att]); o.mods.draconic = c.type;
        const cnet = coolNet(id); const coolCap = coolPool(cnet) / Math.max(1, cnet.targets.filter(x => isDragon(x.type)).length);
        if (s.kind === 'charge' && s.regen === Infinity) { st.state = 'fail'; st.note = `A Grid Tap feeds it without limit, so it overheats and cracks at once: feed it a measured line (a crystal, cell or splitter branch)`; warns.push({ id, msg: `${COMP[c.type].name}: ${st.note}`, issue: true }); break; }
        const hs = heatShare(p.quality), f2 = x => x < 1 ? String(+x.toFixed(3)) : fmt(x);
        // fed on demand (from a cell or through a bleed ground) into storage, it only runs while that storage refills
        const PASS = ['diode', 'fuse', 'regulator', 'resistor', 'lock', 'bleed'];
        let demandFed = false; { let u = (inW[id] || []).find(w => w.to[1] === 'in'); for (let k = 0; u && k < 12; k++) { const uc = comps[u.from[0]]; if (!uc) break; if (uc.type === 'battery' || uc.type === 'bleed') { demandFed = true; break; } if (!PASS.includes(uc.type)) break; u = (inW[uc.id] || []).find(w => w.to[1] === 'in'); } }
        let store = null; { let ws = (outW[id] || []).filter(w => w.from[1] === 'out'); for (let k = 0; ws.length === 1 && k < 12; k++) { const vc = comps[ws[0].to[0]]; if (!vc) break; if (['cap', 'battery', 'slot'].includes(vc.type)) { store = vc; break; } if (!PASS.includes(vc.type)) break; ws = (outW[vc.id] || []).filter(w => w.from[1] === 'out'); } }
        if (s.kind === 'charge' && demandFed && store) {
          const sp = cleanParams(store.type, store.params), storeMana = (store.type === 'cap' ? +sp.size : store.type === 'battery' ? +sp.cap : +sp.size) * MANA_PER_SP;
          const H = hs * (mult - 1) / mult * storeMana; dragonHeat[id] = H / 6;
          // banked plain mana also pays for cooling, so each plain mana yields fewer than ×mult charged mana
          const effMult = 1 / (1 / mult + (coolCap ? H / storeMana : 0));
          o.regen = (s.regen || 0) * mult; if (o.bank) o.bank *= effMult; if (o.bankFill) o.bankFill *= effMult;
          if (H >= CRACK_AT) { st.state = 'fail'; st.note = `Refilling the ${COMP[store.type].name} (${Math.round(storeMana)} mana) in one go makes ${Math.round(H)} heat, past the ${CRACK_AT} crack point: use a smaller store after it`; warns.push({ id, msg: `${COMP[c.type].name}: ${st.note}`, issue: true }); break; }
          st.note = `${QNAME[p.quality]} ×${mult}, runs only while the ${COMP[store.type].name} refills: ${f2(s.regen || 0)} → ${f2(o.regen)} mana/s of ${att} mana; each refill makes ${f2(H)} heat` + (coolCap ? `, which the cooler clears in ${dur(H / coolCap)}` : '');
          if (!coolCap) { st.warn = `Each refill adds ${f2(H)} heat and nothing cools it: it cracks after about ${Math.ceil(CRACK_AT / H)} refills. Wire an Active Cooler to its cool pin`; warns.push({ id, msg: `${COMP[c.type].name}: ${st.warn}`, issue: true }); }
          else if (H / coolCap > 6 + 1e-9) st.warn = `The cooler needs ${dur(H / coolCap)} to clear one refill's heat, so refilling every round builds heat`;
          out.out = pass(o); break;
        }
        if (s.kind === 'charge') {
          o.regen = (s.regen === Infinity ? Infinity : (s.regen || 0) * mult); if (o.bank) o.bank *= mult; if (o.bankFill) o.bankFill *= mult;
          const heat = s.regen === Infinity ? Infinity : hs * (mult - 1) * (s.regen || 0); dragonHeat[id] = heat;
          const net = heat - coolCap;
          st.note = `${QNAME[p.quality]} ×${mult}: ${f2(s.regen || 0)} → ${f2(o.regen)} mana/s of ${att} mana, making ${f2(heat)} heat/s`;
          if (net > 1e-9) { st.warn = coolCap ? `Makes ${fmt(heat)} heat/s but the cooler only pulls out ${fmt(coolCap)}/s: cracks in about ${dur(CRACK_AT / net)}` : `Makes ${fmt(heat)} heat/s and nothing cools it: cracks in about ${dur(CRACK_AT / net)}. Wire an Active Cooler to its cool pin`; warns.push({ id, msg: `${COMP[c.type].name}: ${st.warn}`, issue: true }); }
        } else {
          const extra = (s.mana || 0) * (mult - 1); o.mana = (s.mana || 0) * mult;
          const heat = hs * extra * MANA_PER_SP; dragonHeat[id] = 0;
          if (heat >= CRACK_AT) { st.state = 'fail'; st.note = `Amplifying a ${fmt(s.mana)} SP burst ×${mult} dumps ${Math.round(heat)} heat at once, past the ${CRACK_AT} crack point: feed it a steady trickle instead`; break; }
          st.note = `${QNAME[p.quality]} ×${mult}: ${fmt(s.mana)} → ${fmt(o.mana)} SP of ${att} mana; each use dumps ${Math.round(heat)} heat` + (coolCap ? ` (the cooler clears it in ${dur(heat / coolCap)})` : ' with nothing to cool it');
        }
        out.out = pass(o); break;
      }
      case 'cooler': {
        const s = one('in'); const cap = Math.max(0.5, +p.size || 1); const net = coolNet(id);
        if (!net.targets.length) st.warn = 'Not attached: wire its cool pin to the cool pin of the part it should cool, or to a Cooling Junction';
        if (!powered(s) || s.kind === 'data') { st.state = 'off'; st.note = 'No power: a cooler needs mana to run'; coolOut[id] = 0; break; }
        if (s.attune && s.attune !== 'frozen') { st.state = 'fail'; st.note = `Runs on plain or frozen mana only: ${s.attune} mana cannot power it (feed it from before the dragon system)`; warns.push({ id, msg: `Active Cooler: ${st.note}`, issue: true }); coolOut[id] = 0; break; }
        const fz = s.attune === 'frozen'; st.frozen = fz;
        const supply = s.kind === 'charge' ? (s.regen === Infinity ? Infinity : (s.regen || 0) * (fz ? 3 : 1)) : Infinity;
        const can = Math.min(fz ? cap * 2 : cap, supply); coolOut[id] = can;
        const o = sig(0, id, 'cool'); o.cool = can; o.coolPulse = s.kind !== 'charge'; out.cool = pass(o);
        st.note = s.kind === 'charge' ? `Can remove ${fmt(can)} heat/s` + (supply < cap ? ` (its ${fmt(supply)} mana/s power line limits it below its ${fmt(cap)} heat/s size)` : '') : `Runs on bursts: removes up to ${fmt(cap)} heat/s while powered`;
        if (fz) st.note += ' · frozen coolant: twice its size, and each mana removes 3 heat';
        if (net.junctions.length) st.note += ` · shared through ${net.junctions.length === 1 ? 'a Cooling Junction' : net.junctions.length + ' Cooling Junctions'} with ${net.targets.length} part${net.targets.length === 1 ? '' : 's'}`;
        break;
      }
      case 'cjunction': {
        const net = coolNet(id), pool = coolPool(net); st.state = pool > 0 ? 'on' : 'off';
        st.note = net.coolers.length ? `Shares ${fmt(pool)} heat/s of cooling from ${net.coolers.length} cooler${net.coolers.length === 1 ? '' : 's'} between ${net.targets.length} part${net.targets.length === 1 ? '' : 's'}` : 'No Active Cooler feeds this junction';
        if (!net.coolers.length) st.warn = 'Wire an Active Cooler\'s cool pin into one of its inputs';
        else if (!net.targets.length) st.warn = 'Nothing to cool: wire its output to the cool pins of the parts it should cool';
        break;
      }
      case 'attuner': { const s = one('in'); if (!powered(s)) break; const o = clone(s); if (!o.el.includes(p.el)) o.el.push(p.el); out.out = pass(o); break; }
      case 'resus': {
        const s = one('in'); if (!powered(s) || s.kind === 'data') break;
        if (s.attune && !ATT_RUNES[s.attune].includes('resus')) { st.state = 'fail'; st.note = `${s.attune[0].toUpperCase() + s.attune.slice(1)} mana can't power a ${COMP['resus'].name}: it can only feed a ${ATT_OUT[s.attune]}`; warns.push({ id, msg: st.note, issue: true }); break; }
        if (s.spell) { st.state = 'fail'; st.note = 'Line already carries a spell pattern'; break; }
        const o = clone(s); if (o.kind === 'charge') { o.kind = 'pulse'; o.mana = instantSP(s); o.instant = true; }
        const hasL = o.el.includes('lightning'), hasLife = o.el.includes('life');
        if (!hasL) { st.state = 'fail'; st.note = hasLife ? 'Life essence but no lightning: nothing to jolt the heart with' : 'Needs lightning and life essence (socket the cores upstream)'; break; }
        o.spell = hasLife ? 'resus' : 'jolt'; if (!hasLife) st.warn = 'No life essence: this will shock, not stabilise';
        out.out = pass(o); break;
      }
      case 'touch': case 'object': case 'rider': case 'coil': case 'lens': case 'contraband': case 'sieve': {
        const s0 = one('in'); if (!powered(s0)) break;
        let s = drawFrom(s0, def.draw || 0); if (!s) break;
        s = clone(s); if (s.kind === 'charge') { s.kind = 'pulse'; s.mana = 1; }
        if (def.adj) s.mods.adj += def.adj;
        if (c.type === 'touch') s.mods.touch = true;
        if (c.type === 'object') { s.mods.object = true; s.mods.size = +p.size; }
        if (c.type === 'rider') s.mods.rider = true;
        if (c.type === 'coil') s.mods.sustain = { coil: id, ext: +p.extend || 600 };
        if (c.type === 'lens') { s.mods.adj += +p.tier; s.mods.lens = (s.mods.lens || 0) + +p.tier; }
        if (c.type === 'contraband') { s.filters = (s.filters || []).concat('harmful'); }
        if (c.type === 'sieve') { s.filters = (s.filters || []).concat('magic'); }
        out.out = pass(s); break;
      }
      case 'idrune': {
        const s = one('in'); if (!powered(s)) { if (anyIn()) { st.state = 'off'; } break; }
        const L = ctx.live && ctx.live.ids, over = L && Object.prototype.hasOwnProperty.call(L, id) ? L[id] : undefined;
        const engraved = p.kind === 'device' ? { id: deviceId(String(p.serial || '').trim() || `${board.key || board.name || ''}/${id}`), name: String(p.name || '').trim() || 'Implement', race: '', age: '', sig: '', device: true }
          : (String(p.sig || '').trim() || String(p.name || '').trim()) ? { id: idFor(p.sig, p.name), name: p.name, race: p.race, age: p.age, sig: p.sig } : null;
        const cp = ctx.live && ctx.live.copyIds && ctx.live.copyIds[id]; const eng = cp ? Object.assign({ race: '', age: '', sig: '' }, cp) : engraved;
        const cur = over !== undefined ? over : eng;
        const notes = [], now = cur; st.engraved = eng;
        if (now) { const o = sig(0, null, 'data'); o.src = clone(s).src; o.data = Object.assign({ race: '', age: '', sig: '' }, now, { from: id }); out.data = pass(o); if (!notes.length && over) notes.push(`Set this run to ${now.name} (${now.id})`); }
        else { const o = sig(0, id, 'logic'); out.blank = pass(o); st.blank = true; if (!notes.length) notes.push('Blank: no ID set, so the blank pin is live'); }
        if (notes.length) st.note = notes.join('; ');
        break;
      }
      case 'encoder': {
        const s0 = one('in'), idS = one('id'); if (!powered(s0)) break;
        if (s0.kind === 'data') { st.state = 'fail'; st.note = 'Needs a powered payload on the in pin (data goes on the id pin)'; break; }
        const s = drawFrom(s0, def.draw); if (!s) break;
        const toS = one('to'), ent = toS && toS.data && !toS.data.addressed ? idFromWave(toS) : null;
        const o = clone(s); o.data = Object.assign(o.data || {}, { addressed: true, sender: idS && idS.data ? idS.data : null, recipient: ent ? ent.name : null, recipientId: ent ? ent.id : null, noRecipient: !ent });
        if (toS && !ent) st.warn = 'The to pin carries no ID, so the package has no recipient (wire a Database\'s picked pin or an Identity Rune)';
        else if (!toS) st.warn = 'Nothing on the to pin: the package has no recipient, so no transponder will accept it. Wire a Database of contacts into to';
        if (idS && idS.hops) o.hops = idS.hops.slice();
        if (!idS || !idS.data) st.warn = 'No sender ID on the id pin: packages go out anonymous and can\'t be returned';
        out.out = pass(o); break;
      }
      case 'router': {
        const s = one('in'); if (!powered(s)) break;
        if (!s.data || !s.data.addressed) { st.state = 'fail'; st.note = 'Package has no address; fit a Packet Encoder before the router'; break; }
        const o = clone(s);
        if (s.data.noRecipient) { out.fallback = pass(o); st.note = 'The package has no recipient, so nothing answers on the local wave: it goes out the fallback pin'; }
        else if (ctx.linked && Array.isArray(ctx.localIds)) { if (ctx.localIds.includes(s.data.recipientId)) { out.local = pass(o); st.note = 'Recipient answered on the local wave'; } else { out.fallback = pass(o); st.note = 'No answer on the local wave, so the package goes out the fallback pin'; } }
        else if (ctx.recipient === 'local') { out.local = pass(o); st.note = 'Recipient answered on the local wave'; }
        else { out.fallback = pass(o); st.note = 'No local answer, so the package goes out the fallback pin'; }
        break;
      }
      case 'receiver': {
        const s0 = one('in'); if (!powered(s0)) break;
        if (!ctx.inbound) { st.state = 'off'; st.note = 'Listening: nothing incoming'; break; }
        const o = sig(1, null, 'pulse'); o.src = clone(s0).src; o.trace = clone(s0).trace;
        if (ctx.inType === 'reply') { const rid = ctx.inReply && ctx.inReply.id ? ctx.inReply.id : (ctx.inReplyId || 'MAT-IRON'), ans = ctx.inReply && ctx.inReply.name !== undefined ? { name: ctx.inReply.name, tower: ctx.inReply.tower } : towerAnswer(rid, lib, ctx);
          if (ans.none) { st.state = 'fail'; st.note = 'No tower in your library answers lookups: it needs an implement with a Wave Receiver, a Database and an antenna, uplink or mast'; break; }
          o.data = { reply: { id: rid, name: ans.name || null, tower: ans.tower || null } }; out.out = pass(o); st.note = `Heard ${ans.tower || 'the tower'} reply about ${rid}`; break; }
        if (ctx.inType === 'lookup') { const lid = ctx.inLookupId || 'MAT-IRON'; o.data = { lookupReq: { id: lid, from: ctx.inFrom || 'a device' } }; out.out = pass(o); st.note = `Heard a lookup request for ${lid}`; break; }
        if (ctx.inPacket) { const k = ctx.inPacket, snd = k.sender;
          o.data = { incoming: { type: k.type, from: snd ? snd.name : 'an unknown device', fromId: snd ? snd.id : null, toId: k.recipientId || null, to: k.recipient || null, toMe: true, spell: k.spell || null, item: k.item || null, live: true }, sender: snd };
          st.note = k.type === 'beacon' ? `Heard ${snd ? snd.name + '\'s' : 'a'} beacon${snd ? ` (${snd.id})` : ''}` : `Heard a ${k.type} from ${snd ? `${snd.name} (${snd.id})` : 'an unknown device'}${k.recipientId ? `, addressed to ${k.recipientId}` : ', with no recipient'}`;
          out.out = pass(o); break; }
        o.data = { incoming: { type: ctx.inType || 'call', from: ctx.inFrom || 'Saahan', toMe: ctx.inTo !== 'other' } };
        out.out = pass(o); break;
      }
      case 'sigmatch': {
        const s = one('in'), idS = one('id'); if (!powered(s)) break;
        if (!s.data || !s.data.incoming) { st.state = 'fail'; st.note = 'Nothing incoming to check (wire a Wave Receiver into the in pin)'; break; }
        if (!idS || !idS.data || !idS.data.id) { st.state = 'fail'; st.note = 'No Identity Rune on the id pin, so there is nothing to compare against'; break; }
        const inc = s.data.incoming, o = clone(s); o.data.incoming = Object.assign({}, inc, { mine: idS.data.id, who: idS.data.name });
        let ok, why;
        if (p.check === 'from') { ok = !!inc.fromId && inc.fromId === idS.data.id; why = ok ? `Sent by ${idS.data.name} (${idS.data.id})` : inc.fromId ? `Sent by ${inc.from} (${inc.fromId}), not ${idS.data.id}` : 'The wave carries no sender ID'; }
        else if (inc.live) { ok = !!inc.toId && inc.toId === idS.data.id; why = ok ? `Addressed to ${idS.data.id}, this implement` : inc.toId ? `Addressed to ${inc.toId}, not ${idS.data.id}` : inc.type === 'beacon' ? 'A beacon is not addressed to anyone' : 'The wave has no recipient'; }
        else { ok = !!inc.toMe; why = ok ? `Addressed to ${idS.data.id}, this implement` : `Addressed to a different ID, not ${idS.data.id}`; }
        st.note = why; if (ok) out.match = pass(o); else { st.ignored = true; o.data.incoming.toMe = false; out.other = pass(o); }
        break;
      }
      case 'sorter': {
        const s = one('in'); if (!powered(s)) break;
        if (!s.data || !s.data.incoming) { st.state = 'fail'; st.note = 'Only sorts incoming waves'; break; }
        const o = clone(s), ty = s.data.incoming.type; if (ty === 'parcel') out.parcel = pass(o); else if (ty === 'call' || !s.data.incoming.live) out.call = pass(o); else { st.state = 'off'; st.note = `A ${ty} is neither a call nor a parcel (use a Packet Filter on type)`; } break;
      }
      case 'database': {
        const sIn = one('in'), lk = one('lookup'), ln = one('learn');
        const learned = (ctx.live && ctx.live.learned && ctx.live.learned[id]) || [];
        const own = p.kind === 'materials' && p.source === 'materials' ? Object.values(MATERIALS).map(m => ({ id: m.id, name: m.name })) : (p.entries || []);
        const all = own.concat(learned.filter(e => !own.some(x => x.id === e.id)));
        const notes = [];
        if (powered(sIn) && sIn.kind !== 'data') {
          if (!all.length) { st.state = 'fail'; st.note = 'The database is empty: add entries in its settings'; }
          else { const want = ctx.pick && ctx.pick[id], e = all.find(x => x.id === want) || all[0]; st.pickable = all.map(x => ({ id: x.id, name: x.name })); st.picked = e.id;
            const o = clone(sIn); o.data = Object.assign({}, o.data || {}, { entry: { id: e.id, name: e.name, kind: p.kind } }); o.hops = (sIn.hops || []).slice(); out.picked = pass(o); notes.push(`Picked ${e.name} (${e.id})`); } }
        const idOf = sg => { const d = sg && sg.data; if (!d) return null; if (d.lookupReq) return d.lookupReq.id; if (d.sense && d.sense.mat) return d.sense.mat; if (d.entry) return d.entry.id; if (d.lookup) return d.lookup.id; if (d.reply) return d.reply.id; return null; };
        const lnId = ln && ln.data && !ln.data.reply ? idFromWave(ln) : null;
        if (lnId) { st.learn = { id: lnId.id, name: lnId.name }; const known = all.some(x => x.id === lnId.id); const o = clone(ln); o.data = Object.assign({}, ln.data, { ident: { id: lnId.id, name: lnId.name, kind: p.kind } }); out.known = pass(o); notes.push(known ? `Already knew ${lnId.id} as ${lnId.name}` : `Learned ${lnId.name} (${lnId.id})`); }
        else if (ln && ln.data && ln.data.reply) {
          const r = ln.data.reply;
          if (r.name) { st.learn = { id: r.id, name: r.name }; const o = clone(ln); const known = all.some(x => x.id === r.id);
            o.data = Object.assign({}, ln.data, { ident: { id: r.id, name: r.name, kind: p.kind }, sense: { mat: r.id, name: r.name, bySight: false, bySpell: false, kind: 'unknown' } }); out.known = pass(o); notes.push(known ? `Already knew ${r.id} as ${r.name}` : `Learned ${r.id} is ${r.name}`); }
          else { notes.push(`The tower doesn't know ${r.id} either`); const o = clone(ln); o.data = Object.assign({}, ln.data, { lookup: { id: r.id, kind: p.kind, failed: true } }); out.unknown = pass(o); } }
        else if (lk && powered(lk)) {
          const key = idOf(lk);
          if (!key) { st.state = 'off'; st.note = 'Nothing to look up: this wave carries no ID (the lookup pin needs a sensor find, a pick, a reply or a lookup request)'; break; }
          const e = all.find(x => x.id === key), o = clone(lk);
          if (e) { o.data = Object.assign({}, lk.data, { ident: { id: e.id, name: e.name, kind: p.kind } }); if (o.data.sense) o.data.sense = Object.assign({}, o.data.sense, { name: e.name }); out.known = pass(o); notes.push(`Looked up ${key}: ${e.name}`); }
          else { o.data = Object.assign({}, lk.data, { lookup: { id: key, kind: p.kind } }); out.unknown = pass(o); notes.push(`Looked up ${key}: not in this database`); } }
        if (notes.length) st.note = notes.join('; '); else if (st.state !== 'fail') { st.state = 'off'; st.note = `${all.length} entr${all.length === 1 ? 'y' : 'ies'}${learned.length ? ` (${learned.length} learned this run)` : ''}`; }
        break;
      }
      case 'pktprobe': { const s = one('in'); if (!powered(s)) break; const o = clone(s); out.out = pass(o);
        st.note = s.data ? 'Packet: ' + (packetFields(s.data).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'no readable fields') : 'No packet on this line (plain mana or a signal)'; break; }
      case 'pktfilter': {
        const s = one('in'); if (!powered(s)) break;
        if (!s.data) { st.state = 'fail'; st.note = 'No packet on this line to check'; break; }
        const d = s.data, inc = d.incoming, want = String(p.value || '').trim().toLowerCase();
        const sx = d.sense, SF = { material: sx && sx.mat ? (sx.name ? [sx.mat, sx.name] : [sx.mat]) : null, state: sx && sx.mat && sx.name ? (MATERIALS[sx.mat] || {}).state : null, kind: sx ? sx.kind : null, size: sx ? sx.size : null, sight: sx ? (sx.bySight ? 'yes' : 'no') : null, spell: sx ? (sx.bySpell ? 'yes' : 'no') : null };
        if (p.field in SF) { const v = SF[p.field], vals = Array.isArray(v) ? v : [v], hitS = vals.some(x => x != null && String(x).toLowerCase() === want), o = clone(s), shown = Array.isArray(v) ? v[1] : v;
          if (hitS) { out.pass = pass(o); st.note = `${p.field[0].toUpperCase() + p.field.slice(1)} is ${shown}: out through pass`; } else { out.other = pass(o); st.note = `${p.field[0].toUpperCase() + p.field.slice(1)} is ${shown == null ? 'not known (no sensor find)' : shown}, not ${p.value}: out through other`; } break; }
        const val = p.field === 'type' ? (inc ? inc.type : d.addressed ? 'package' : 'identity') : p.field === 'from' ? (inc ? inc.from : d.sender ? d.sender.name : d.name) || '' : (inc ? (inc.toMe ? 'me' : 'someone else') : d.recipient) || '';
        const hit = String(val).toLowerCase() === want; const o = clone(s);
        if (hit) { out.pass = pass(o); st.note = `${p.field === 'type' ? 'Type' : p.field === 'from' ? 'From' : 'To'} is ${val}: out through pass`; }
        else { out.other = pass(o); st.note = `${p.field === 'type' ? 'Type' : p.field === 'from' ? 'From' : 'To'} is ${val || 'blank'}, not ${p.value}: out through other`; }
        break;
      }
      case 'pktsource': {
        const o = sig(1, id, 'pulse'); sources[id] = { kind: 'intake', rate: 0 };
        o.data = { incoming: { type: p.type, from: p.from || 'Saahan', toMe: p.to !== 'other' } };
        out.out = pass(o); st.note = `Test packet: ${p.type} from ${p.from || 'Saahan'}${p.to === 'other' ? ' (to someone else)' : ''}`; break;
      }
      case 'scanner': { const s0 = one('in'); if (!powered(s0)) break; const s = drawFrom(s0, def.draw); if (!s) break; const o = clone(s); o.mods.scanner = true; out.out = pass(o); break; }
      default: {
        if (def.emitter) {
          const list = (ins.in || []).concat(c.type === 'antenna' ? (ins.id || []) : []);
          if (!list.length) break;
          st.state = 'on';
          for (const s0 of list) {
            const s = s0.kind === 'charge' ? Object.assign(clone(s0), { kind: 'pulse', mana: 1 }) : s0;
            const r = resolve(s, c, p, ctx, lib, board);
            r.emitter = id; r.trace = s.trace.concat(id); r.src = Object.keys(s.src);
            if (s0.notes && s0.notes.length) { r.lines = (r.lines || []).concat(s0.notes); if (s0.delay) r.delay = s0.delay; }
            if (s0.data) r.packet = { fields: packetFields(s0.data), hops: (s0.hops || []).concat([{ id, type: c.type, name: def.name, note: r.ok ? (r.title || 'Received') : r.fail }]) };
            if (r.ok && r.sustain) costs.push({ id: r.sustain.coil, label: `Sustain Coil: ${SPELLS[r.spell].name} every ${dur(r.sustain.every)}`, rate: r.sustain.rate });
            results.push(r);
            if (!r.ok) { st.state = 'fail'; st.note = r.fail; }
          }
        }
      }
    }
    // packets: every part a data-carrying signal leaves adds a line to its trace
    { const seenP = new Set(); for (const port in out) { const so = out[port]; if (!so || !so.data || seenP.has(so)) continue; seenP.add(so); so.hops = (so.hops || []).concat([{ id, type: c.type, name: COMP[c.type].name, note: hopNote(c, p, so, st) }]); } }
    // fan-out: a pin wired to several parts splits its signal evenly
    for (const port in out) {
      const s = out[port]; if (!s) continue;
      const ws = (outW[id] || []).filter(w => w.from[1] === port);
      const shared = s.kind === 'charge' && (c.type === 'battery' || c.type === 'grid' || c.type === 'latch' || c.type === 'relay' || c.type === 'modin' || c.type === 'bleed'); // demand-driven: each branch can draw up to the full rate
      for (const w of ws) wireSig[w.id] = ws.length > 1 && !shared ? scale(s, 1 / ws.length) : s;
    }
    if (!anyIn() && pins.ins.length && st.state === 'idle') { st.state = 'idle'; st.note = st.note || 'Not connected'; }
    if (inLog.length || !pins.ins.length) {
      const outLog = [];
      for (const port of pins.outs) {
        const sgl = out[port]; const ws = (outW[id] || []).filter(w => w.from[1] === port);
        outLog.push({ port, sig: sgl ? summ(sgl) : null, wires: ws.map(w => ({ id: w.id, to: w.to[0], sig: wireSig[w.id] && sgl ? summ(wireSig[w.id]) : null })) });
      }
      log.push({ id, type: c.type, state: st.state, note: st.note, warn: st.warn || null, ins: inLog, outs: outLog,
        results: results.slice(resStart).map(r => ({ ok: r.ok, title: r.title, fail: r.fail, spellCost: r.spellCost, excess: r.excess, mana: r.mana })) });
    }
  }
  for (const c of board.comps) if (c.type === 'idrune' && status[c.id] && status[c.id].state !== 'off' && status[c.id].state !== 'fail') {
    const st = status[c.id], late = (inW[c.id] || []).filter(lateW), on = w => wireSig[w.id] && (wireSig[w.id].kind === 'logic' || wireSig[w.id].data || (wireSig[w.id].mana || 0) > 0);
    const rs = late.find(w => w.to[1] === 'reset' && on(w)), set = late.find(w => w.to[1] === 'set' && on(w));
    if (rs) { st.resetId = true; st.note = st.engraved ? `Reset: goes back to ${st.engraved.name} (${st.engraved.id})` : 'Reset: goes back to blank'; }
    else if (set) { const nid = idFromWave(wireSig[set.id]);
      if (nid) { st.setId = nid; st.note = `Set to ${nid.name} (${nid.id})${ctx.live ? '' : '; in a live run it keeps this ID until reset'}`; } else st.note = 'Nothing to set: the wave on the set pin carries no ID'; }
    delete st.engraved; }
  const live = Object.keys(wireSig);
  { const done = new Set(); for (const c of board.comps) if (c.type === 'cooler') { const net = coolNet(c.id); if (done.has(net.ids)) continue; done.add(net.ids);
      const pool = coolPool(net), need = net.targets.reduce((a, t) => a + (dragonHeat[t.id] || 0), 0);
      if (need > pool + 1e-9) { const msg = `${net.coolers.length > 1 ? 'These coolers remove' : 'This cooler removes'} ${fmt(pool)} heat/s, but the parts ${net.coolers.length > 1 ? 'they cool' : 'it cools'} make ${fmt(need)} heat/s: they crack in about ${dur(CRACK_AT / (need - pool))}`;
        for (const cc of net.coolers) if (status[cc.id]) status[cc.id].warn = msg; warns.push({ id: net.coolers[0].id, msg: `Active Cooler: ${msg}`, issue: true }); }
      else if (need > 0) for (const cc of net.coolers) if (status[cc.id] && status[cc.id].state !== 'fail') status[cc.id].note = (status[cc.id].note || '') + `; keeping up with ${fmt(need)} heat/s`; } }
  const wireAtt = {}; for (const [wid, s] of Object.entries(wireSig)) if (s && s.attune) wireAtt[wid] = s.attune;
  const wirePkt = {}; for (const [wid, sg] of Object.entries(wireSig)) if (sg && sg.data) wirePkt[wid] = packetFields(sg.data);
  return { results, status, sources, live, warns, looped, log, metered, costs, modules, modOut, wireAtt, wirePkt };
}

const INSTANT = 1;            // seconds: a Spell Matrix holds nothing, so it can only take what reaches it in this moment
// SP a steady line can hand over in one instant (a cell is limited by its output and by what it holds)
function instantSP(s) { if (s.regen === Infinity) return 13; let sp = (s.regen || 0) * INSTANT / MANA_PER_SP; if (s.bank) sp = Math.min(sp, s.bank); return sp; }
function crystalRate(p) { if (p.rate != null) return +p.rate; if (p.regen != null) return +p.regen / 8; return 0.25; }
// only the first crystal on a board does anything; the rest have no effect
function firstCrystal(board) { if (isModuleBoard(board)) return null; const c = (board.comps || []).find(c => (c.type === 'intake' || c.type === 'proto') && !String(c.id).includes('/')); return c ? c.id : null; }
// a board is a module when it has module ports or link/power inputs; crystals placed on one never work
function isModuleBoard(board) { return !!(board && (board.comps || []).some(c => c.type === 'modin' || c.type === 'modout')); }
function crystalInModule(board, id, ctx) { return !!((ctx && ctx.moduleIn) || String(id).includes('/') || isModuleBoard(board)); }
// the ID a wave carries: a sender on an incoming wave, a beacon, an identity line, a picked contact or a tower answer
const isMatrix = t => t === 'matrix' || t === 'cmatrix';
function idFromWave(sg) { const d = sg && sg.data; if (!d) return null;
  if (d.incoming && d.incoming.fromId) return { id: d.incoming.fromId, name: d.incoming.from || d.incoming.fromId };
  if (d.sender && d.sender.id) return { id: d.sender.id, name: d.sender.name || d.sender.id, race: d.sender.race, age: d.sender.age };
  if (d.id && d.name !== undefined && !d.addressed) return { id: d.id, name: d.name || d.id, race: d.race, age: d.age };
  if (d.entry && d.entry.id) return { id: d.entry.id, name: d.entry.name || d.entry.id };
  if (d.ident && d.ident.id) return { id: d.ident.id, name: d.ident.name || d.ident.id };
  return null; }
// an implement's own ID: a hash of its serial, in a different range from people's TX- IDs
function deviceId(serial) { let h = 2166136261 >>> 0, g = 5381; const s = 'device|' + serial;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; g = ((g * 33) ^ s.charCodeAt(i)) >>> 0; }
  const hx = n => n.toString(16).toUpperCase().padStart(8, '0');
  return `DV-${hx(h).slice(0, 4)}-${hx(g).slice(-4)}`; }
function newSerial() { let s = ''; for (let i = 0; i < 12; i++) s += '0123456789abcdef'[Math.floor(Math.random() * 16)]; return s; }
function idFor(sigText, name) {
  let h = 2166136261 >>> 0; const s = (sigText || '') + '|' + (name || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  const a = (h % 9000) + 1000, b = ((h >>> 13) % 9000) + 1000;
  return `TX-${a}-${b}`;
}

// ---------------------------------------------------------------- resolve a signal at an emitter
const LONG = { 30: 90, 60: 120, 120: 240 };
function shapeOf(type, p) {
  switch (type) {
    case 'barrel': return { kind: 'single', range: `${p.range}/${LONG[p.range] || p.range * 2} ft`, target: 'one creature' };
    case 'contact': case 'shock': case 'knuckle': return { kind: 'touch', range: 'Touch', target: 'one creature you touch' };
    case 'blast': return { kind: 'area', range: `Self (${p.size} ft cone)`, target: `each creature in a ${p.size} ft cone`, area: `a ${p.size} ft cone` };
    case 'ring': return { kind: 'area', range: `Self (${p.radius} ft radius)`, target: `each other creature within ${p.radius} ft`, area: `a ${p.radius}-foot radius centred on you (you are unaffected)` };
    case 'line': return { kind: 'area', range: `Self (${p.length} ft line)`, target: `each creature in a ${p.length} ft line`, area: `a ${p.length} ft long, 5 ft wide line` };
    case 'cube': return { kind: 'area', push: true, range: `Self (${p.size} ft cube)`, target: `each creature in a ${p.size} ft cube`, area: `a ${p.size} ft cube pushed out in front of you` };
    case 'vent': return { kind: 'move', range: 'Self', target: 'the wielder' };
    case 'inner': return { kind: 'inner', range: 'Self (inward)', target: p.target === 'pilot' ? 'the pilot' : 'the implement itself' };
    default: return null;
  }
}
function resolve(s, comp, p, ctx, lib, board) {
  const def = COMP[comp.type];
  const R = { ok: true, kind: comp.type, lines: [], warn: [], cost: 0, mana: s.kind === 'data' ? 0 : s.mana };
  const fail = m => { R.ok = false; R.fail = m; R.title = R.title || 'Failed'; return R; };
  if (s.chargeFrom) R.chargeFrom = s.chargeFrom; if (s.chargeChoice) R.chargeChoice = s.chargeChoice;
  if (s.chargeShort && s.charges != null) return fail(s.chargeShort);
  // mana the emitter itself uses
  let mana = s.kind === 'data' ? 0 : s.mana;
  if (def.draw && s.kind !== 'data') { if (mana + 1e-9 < def.draw) return fail(`${def.name} needs ${def.draw} SP to broadcast, only ${fmt(mana)} left`); mana -= def.draw; }

  if (comp.type === 'smallact') {
    if (s.spell !== 'magehand') return fail(s.spell === 'telekinesis' ? 'A Small Actuator runs on Mage Hand (Telekinesis is far more than it can use: use a full Actuator)' : 'A Small Actuator needs an instance of Mage Hand to drive it');
    const steer = s.link ? ', following the pilot\'s intent' : '';
    const T = { fingers: 'Fine finger movement', visor: 'Opens and closes the visor and face plate', vents: 'Opens and shuts the vents and shutters', latches: 'Works the latches and clasps' };
    R.title = `Mage Hand small actuator — ${p.part}`; R.text = `${T[p.part] || T.fingers}${steer}. Up to 10 lb of force.`; R.spell = s.spell; R.stats = { range: 'Self', target: 'the suit' };
    if (s.mods.clock) R.lines.push(`Mage Hand recast every ${dur(s.mods.clock)}.`);
    return R;
  }
  if (comp.type === 'actuator') {
    if (s.spell !== 'telekinesis') return fail(s.spell === 'magehand' ? 'Mage Hand is too weak for a full Actuator: use a Small Actuator' : 'An Actuator needs its own instance of Telekinesis to drive it');
    const sp = SPELLS[s.spell], steer = s.link ? ' following the pilot\'s intent from the pilot link' : '';
    const T = { arms: `The arms move${steer}, lifting and grappling with the wearer\'s Strength; unarmed strikes deal 2d6 + Strength modifier bludgeoning damage.`,
      legs: `The legs walk and carry the implement${steer}: 45 ft walking speed.`, spine: `The spine keeps the frame balanced and upright${steer}. The moving frame imposes disadvantage on Stealth checks.`,
      hands: `The hands grip and manipulate${steer}.` };
    R.title = `${sp.name} actuator — ${p.limb}`; R.text = T[p.limb] || T.arms; R.spell = s.spell; R.stats = { range: 'Self', target: 'the suit' };
    if (s.mods.held) { const h = s.mods.held; R.lines.push(`One instance of Telekinesis held by the Concentration Core: ${fmt(h.each != null ? h.each : h.upkeep)} mana/s.`); }
    if (!s.link) R.warn.push('No pilot link: nothing tells the actuators where to move');
    return R;
  }
  if (comp.type === 'vent' && !s.spell && s.kind !== 'data') {
    if (mana <= 0) return fail('No power reaches the vent');
    R.title = 'Thrust'; R.text = `Thrusts the wielder up to ${Math.round(30 * mana)} feet horizontally or ${Math.round(15 * mana)} feet straight up. The movement doesn't provoke opportunity attacks.`;
    R.stats = { range: `${Math.round(30 * mana)} ft long / ${Math.round(15 * mana)} ft high`, target: 'the wielder' }; R.spellCost = mana; R.cost = mana; return R;
  }
  if (s.stat && !s.spell && s.kind !== 'data') {
    const nm = STAT_NAME[s.stat.stat], phys = STAT_PHYS[s.stat.stat];
    const apply = () => { R.title = `${nm} ${s.stat.score}`; R.text = `While the implement is worn and powered, the wearer's ${nm} score is ${s.stat.score}, unless it is already higher.`; R.stats = { range: 'Self', target: 'the wearer' }; R.lines.push(`The Phial draws ${PHIAL_DRAW[s.stat.score]} mana/s while active.`); return R; };
    if (comp.type === 'gripframe') return phys ? apply() : fail(`An Exoskeleton Frame applies physical abilities only: route ${/^[AEIOU]/.test(nm) ? 'an' : 'a'} ${nm} Phial to an Inner Emitter set to the wearer`);
    if (comp.type === 'inner' && p.target === 'pilot') return phys ? fail(`A ${nm} Phial is a physical ability: route it to an Exoskeleton Frame`) : apply();
    return fail(`${def.name} cannot apply a Phial: use an Exoskeleton Frame for Strength, Dexterity or Constitution, or an Inner Emitter set to the wearer for Intelligence, Wisdom or Charisma`);
  }
  if (comp.type === 'gripframe') {
    if (s.kind !== 'data' && mana <= 0) return fail('No power reaches the frame');
    return fail('The frame needs a Phial of Strength, Dexterity or Constitution before it');
  }
  if (s.data && s.data.lookupReq && (comp.type === 'antenna' || comp.type === 'uplink' || comp.type === 'mast')) {
    const q = s.data.lookupReq, nm = s.data.ident ? s.data.ident.name : null;
    R.title = nm ? `Lookup answered: ${q.id} is ${nm}` : `Lookup answered: ${q.id} is unknown`;
    R.text = `Sends the answer back to ${q.from}: ${nm ? `${q.id} is ${nm}` : `${q.id} is not in this tower's database`}.`; R.reply = { id: q.id, name: nm }; return R;
  }
  if (s.data && (s.data.ident || s.data.lookup || s.data.reply || s.data.entry) && (comp.type === 'display' || comp.type === 'uplink' || comp.type === 'antenna')) {
    const d = s.data, lab = k => k === 'materials' ? 'Material' : k === 'contacts' ? 'Contact' : 'Record';
    if (comp.type === 'display') {
      const msg = d.ident ? `${lab(d.ident.kind)}: ${d.ident.name} (${d.ident.id})` : d.lookup ? (d.lookup.failed ? `${d.lookup.id}: unknown, not even the tower knows it` : `Unknown ${d.lookup.id}: asking the tower…`) : d.reply ? (d.reply.name ? `${d.reply.tower || 'Tower'}: ${d.reply.id} is ${d.reply.name}` : `${d.reply.tower || 'Tower'}: ${d.reply.id} is unknown`) : `Selected: ${d.entry.name} (${d.entry.id})`;
      R.title = msg; R.text = `The Display Crystal shows "${msg}".`;
      return R;
    }
    if (d.lookup && !d.lookup.failed) { R.title = 'Tower lookup sent'; R.text = `Asks the tower network what ${d.lookup.id} is. A tower looks it up in its own database and the answer comes back as an incoming wave${ctx.live ? ' by the end of the round' : ' (set Incoming to a tower reply to test it)'}.`; R.lookup = { id: d.lookup.id }; R.stats = { range: comp.type === 'antenna' ? 'about 1 mile' : 'tower network', target: 'the nearest tower' }; return R; }
  }
  if (s.data && s.data.incoming) {
    const inc = s.data.incoming, it = ITEMS[ctx.item] || ITEMS.letter;
    if (!inc.toMe) { R.title = 'Ignored'; R.text = `A wave for another ID reached the ${def.name}, which ignores it.`; return R; }
    const mine = inc.who || 'the holder';
    if (comp.type === 'arrival') {
      if (inc.type !== 'parcel') { R.title = 'Incoming call'; R.text = `A call from ${inc.from} reaches the holder through the caller's own Message spell; nothing forms at the pad.`; return R; }
      R.title = 'Parcel received'; R.text = `A package from ${inc.from} re-forms within 5 ft of the implement, addressed to ${mine}${inc.mine ? ` (${inc.mine})` : ''}.`;
      R.outcome = { ok: true, msg: `${it.name} from ${inc.from} arrives.` }; return R;
    }
    if (comp.type === 'display') { R.title = 'Caller display'; R.text = `Shows "${{ call: 'Call', parcel: 'Parcel', signal: 'Signal', beacon: 'Beacon', spell: 'Spell' }[inc.type] || 'Wave'} from ${inc.from}${inc.fromId ? ` (${inc.fromId})` : ''}".`; return R; }
    if (inc.type === 'signal' || inc.type === 'beacon') { R.title = inc.type === 'beacon' ? 'Beacon heard' : 'Signal received'; R.text = `${inc.type === 'beacon' ? 'A beacon' : 'A signal'} from ${inc.from}${inc.fromId ? ` (${inc.fromId})` : ''} reaches the ${def.name}; it carries no spell, so nothing is released.`; return R; }
    return fail(`${def.name} can't handle an incoming wave`);
  }
  // data only
  if (!s.spell && s.data && s.data.addressed && (comp.type === 'antenna' || comp.type === 'uplink')) {
    const d = s.data, who = d.recipient ? `${d.recipient}${d.recipientId ? ` (${d.recipientId})` : ''}` : 'no one';
    R.title = 'Signal sent'; R.text = `Sends a signal packet${d.sender ? ` from ${d.sender.name} (${d.sender.id})` : ''} to ${who} ${comp.type === 'antenna' ? 'on the local wave' : 'through the tower network'}. It carries no spell, only the fact that it was sent.`;
    R.wave = { type: 'signal', sender: d.sender ? { id: d.sender.id, name: d.sender.name, race: d.sender.race, age: d.sender.age } : null, recipientId: d.recipientId || null, recipient: d.recipient || null, via: comp.type };
    if (d.noRecipient) { R.outcome = route(comp, s, ctx, lib, {}); } else if (comp.type === 'uplink') R.outcome = route(comp, s, ctx, lib, { name: 'The signal' });
    else if (ctx.recipient !== 'local' && !ctx.linked) R.outcome = { ok: false, msg: `${who} isn't on the local wave, so the signal goes unheard.` };
    return R;
  }
  if (!s.spell) {
    if (s.data && s.data.id && !s.data.addressed) {
      const d = s.data;
      if (comp.type === 'display') { R.title = 'Identity card'; R.text = d.device || (!d.race && !d.age) ? `Shows ${d.name} · ID ${d.id}` : `Shows ${d.name} · ${d.race} · age ${d.age} · ID ${d.id}`; R.data = d; return R; }
      if (comp.type === 'antenna') { R.title = 'Network beacon'; R.text = `Quietly announces ${d.name}'s ID (${d.id}) on the local network, so other transponders within about 1 mile can find, call and send to this holder.`; R.data = d; R.wave = { type: 'beacon', sender: { id: d.id, name: d.name, race: d.race, age: d.age }, via: 'antenna' }; return R; }
      if (comp.type === 'mast') { R.title = 'Tower registry'; R.text = `Registers ${d.name} (${d.id}) with the tower.`; return R; }
      return fail(`${def.name} can't do anything with identity data`);
    }
    if (comp.type === 'mast') {
      R.title = 'Relay mast online';
      R.text = `Listening for uplinks across ${p.reach === 'city' ? 'the whole city (~10 miles)' : 'its district (~3 miles)'}. ${p.link === 'yes' ? 'Joined to the tower network, so it can forward packages to towers in other cities.' : 'Stand-alone: it can only deliver inside its own reach.'}`;
      R.tower = { reach: p.reach, link: p.link === 'yes', scanner: !!s.mods.scanner, filters: s.filters || [] };
      if (!s.mods.scanner) R.warn.push('No Signature Scanner: the tower can receive packages but can\'t tell who they are for');
      return R;
    }
    if (comp.type === 'display') return fail('A Display Crystal needs ID data from an ID Rune to show anything; raw mana does nothing');
    if (s.attune) return fail(`${s.attune[0].toUpperCase() + s.attune.slice(1)} mana can't be let out raw: it can only feed a ${ATT_OUT[s.attune]}`);
    if (mana <= 0) return fail('No mana reaches the emitter');
    if (comp.type === 'shock' && s.el.includes('lightning')) { R.title = 'Static snap'; R.text = `Releases ${fmt(mana)} SP as a harmless static snap. There is no rune pattern to shape it.`; return R; }
    R.title = 'Raw discharge'; R.text = `${fmt(mana)} SP sputters out as sparks. There is no spell pattern; add a Spell Matrix.`; R.warn.push('Unshaped mana'); return R;
  }

  if (s.spell === 'concussion') {
    const n = s.charges || 0; if (n < 1) return fail('No charges stored');
    const might = s.el.includes('giant');
    let text, stats; const sh = shapeOf(comp.type, p); const pl = n > 1 ? 's' : '';
    const onHit = s.trigger === 'onhit' || s.trigger === 'kinetic';
    if (sh && sh.kind === 'touch') {
      if (onHit) { text = `Once per turn, when you hit a creature with an unarmed strike, the stored charge${pl} detonate: the target takes an extra ${n}d8 thunder damage.`; stats = { range: 'Touch (your hit)', target: 'the creature you hit', dmg: `${n}d8 thunder`, roll: 'on a hit' }; }
      else { text = `Detonates the stored charge${pl} into one creature you touch. Melee spell attack (+${BASE_ATK}); on a hit it takes ${n}d8 thunder damage.`; stats = { range: 'Touch', target: 'one creature', dmg: `${n}d8 thunder`, roll: `melee spell attack +${BASE_ATK}` }; }
      R.title = `Detonate — ${n} charge${pl}`;
    } else if (comp.type === 'focus' || (sh && sh.kind === 'single')) {
      const rg = sh ? sh.range : '60 ft';
      text = `Fires the stored charge${pl} as a concussive bolt at one creature within ${rg}. Ranged attack; on a hit it takes ${n}d8 thunder damage.`; stats = { range: rg, target: 'one creature', dmg: `${n}d8 thunder`, roll: 'ranged attack' }; R.title = `Concussion Bolt — ${n} charge${pl}`;
    } else if (sh && sh.kind === 'area') {
      text = `The stored charge${pl} explode in ${sh.area}. Each creature in the area makes a Dexterity saving throw (DC 8 + proficiency bonus + Strength modifier), taking ${2 * n}d6 thunder damage on a failure, or half as much on a success${sh.push ? '; on a failure it is also pushed 10 ft away' : ''}.`;
      stats = { range: sh.range, target: sh.target, dmg: `${2 * n}d6 thunder`, roll: 'Dex save DC 8 + prof + Str' }; R.title = `Blast Wave — ${n} charge${pl}`;
    } else if (sh && sh.kind === 'move') {
      text = `An explosion behind you launches you up to ${15 * n} feet in any direction, including upward. This movement doesn't provoke opportunity attacks, and you take no falling damage when you land at the end of it.`; stats = { range: `${15 * n} ft`, target: 'yourself' }; R.title = `Blast Jump — ${n} charge${pl}`;
    } else return fail(`${def.name} can't release a concussion`);
    R.text = text; R.stats = stats; R.spell = 'concussion'; R.level = 0; R.spellCost = n * (s.chargeSize || 1); R.cost = R.spellCost; R.excess = 0;
    R.lines.push('Spends every stored charge that reaches it.');
    return R;
  }
  if (s.spell === 'drune') {
    const dt = s.rdtype || 'fire', n = s.charges ? s.charges : Math.floor(mana + 1e-9), D = dt[0].toUpperCase() + dt.slice(1);
    if (n < 1) return fail('A Damage Rune needs at least 1 SP, or one stored charge, to deal damage');
    const sh = shapeOf(comp.type, p), phys = ['bludgeoning', 'piercing', 'slashing'].includes(dt), dmg = `${n}d6 ${dt}`, onHit = s.trigger === 'onhit' || s.trigger === 'kinetic';
    if (phys && !s.projectile && sh && sh.kind !== 'touch' && sh.kind !== 'inner') return fail(`${D} damage needs something physical to carry it: put a projectile spell (such as a Prestidigitation matrix) before the rune, or release it by touch`);
    let text, stats;
    if (sh && sh.kind === 'touch') {
      if (onHit) { text = `Once per turn, when you hit a creature with an unarmed strike, the rune releases: the target takes an extra ${dmg} damage.`; stats = { range: 'Touch (your hit)', target: 'the creature you hit', dmg, roll: 'on a hit' }; }
      else { text = `Releases into one creature you touch. Melee spell attack (+${BASE_ATK}); on a hit it takes ${dmg} damage.`; stats = { range: 'Touch', target: 'one creature', dmg, roll: `melee spell attack +${BASE_ATK}` }; }
    } else if (comp.type === 'focus' || (sh && sh.kind === 'single')) { const rg = sh ? sh.range : '60 ft';
      text = `Fires a bolt of ${dt}${s.projectile ? ' riding the conjured projectile' : ''} at one creature within ${rg}. Ranged spell attack (+${BASE_ATK}); on a hit it takes ${dmg} damage.`; stats = { range: rg, target: 'one creature', dmg, roll: `ranged spell attack +${BASE_ATK}` };
    } else if (sh && sh.kind === 'area') { text = `Releases a burst of ${dt} in ${sh.area}. Each creature in it makes a Dexterity saving throw (DC ${BASE_DC}), taking ${dmg} damage on a failure, or half as much on a success.`; stats = { range: sh.range, target: sh.target, dmg, roll: `Dex save DC ${BASE_DC}` }; }
    else return fail(`${def.name} can't release a Damage Rune`);
    if (s.lockTarget) { const lt = lockCheck(s.lockTarget, stats.range); if (lt.fail) return fail(lt.fail); stats.target = senseDesc(s.lockTarget); text = text.replace(/one creature( you touch)?/, senseDesc(s.lockTarget)); R.lines.push(`Target Lock: aimed at ${senseDesc(s.lockTarget)}.`); }
    R.title = `${D} Rune — ${n}d6`; R.text = text; R.stats = stats; R.spell = 'drune'; R.level = 0;
    R.spellCost = s.charges ? n * (s.chargeSize || 1) : n; R.cost = R.spellCost; R.excess = s.charges ? 0 : Math.max(0, mana - n);
    R.lines.push(s.charges ? 'Each stored charge adds 1d6.' : 'Each full SP that reaches it adds 1d6.');
    return R;
  }
  if (s.spell === 'discharge' || s.spell === 'frostdis' || s.spell === 'flamedis') {
    if (mana <= 0) return fail('No charge reaches the emitter');
    if (!s.projectile && (comp.type === 'barrel' || comp.type === 'blast')) return fail(`${def.name} has nothing to launch: it needs a projectile spell on the line, such as a Prestidigitation matrix, before the rune`);
    const size = s.chargeSize || 2; const n = s.charges || Math.max(1, Math.floor(mana / size + 1e-9));
    const mult = Math.pow(2, n - 1), elD = s.spell === 'frostdis' ? 'cold' : s.spell === 'flamedis' ? 'fire' : (s.el.includes('lightning') ? 'lightning' : null);
    const dmg = `${mult}d8 force` + (elD ? ` + ${mult}d8 ${elD}` : '');
    const rider = '';
    let range, target, roll, text; const sh = shapeOf(comp.type, p);
    const proj = s.projectile ? 'the conjured projectile' : 'the charge';
    if (comp.type === 'focus' || (sh && sh.kind === 'single')) { const rg = sh ? sh.range : '60 ft'; range = rg; target = 'one creature'; roll = 'ranged weapon attack'; text = `Hurls ${proj} with the stored charge${n > 1 ? 's' : ''} at one creature within ${rg}. Ranged weapon attack; on a hit it takes ${dmg} damage.`; }
    else if (sh && sh.kind === 'area') { range = sh.range; target = sh.target; roll = 'Con save DC 8 + prof + Str'; text = `Releases ${proj} and all built-up energy in ${sh.area}. Each creature in it makes a Constitution saving throw (DC 8 + proficiency bonus + Strength), taking ${dmg} damage on a failure.`; }
    else if (sh && sh.kind === 'touch') { range = 'Touch'; target = 'one creature'; roll = 'melee weapon attack'; text = `Drives ${proj} into one creature you strike. Melee weapon attack; on a hit it takes ${dmg} damage.`; }
    else if (sh && sh.kind === 'move') { range = 'Self'; target = 'the wielder'; text = `The discharge kicks the wielder backwards up to ${10 * n} feet.`; }
    else return fail(`${def.name} can't release a discharge`);
    R.title = `${SPELLS[s.spell].name} — ${n} charge${n > 1 ? 's' : ''}`; R.text = text + rider; R.spell = s.spell; R.level = 0; R.tier = n - 1;
    R.spellCost = n * size; R.cost = R.spellCost; R.excess = Math.max(0, mana - n * size);
    R.stats = { range, target, dmg, roll };
    R.lines.push(`Damage doubles for each charge past the first: 1 charge ${elD ? '1d8 + 1d8' : '1d8'}, 2 charges ${elD ? '2d8 + 2d8' : '2d8'}, 3 charges ${elD ? '4d8 + 4d8' : '4d8'}.`);
    if (s.mods.draconic) R.lines.push(s.spell === 'frostdis' ? 'The dragon venting system freezes the charge into dragon-grade cold.' : s.spell === 'flamedis' ? 'The dragon ignition system kindles the charge into dragon-grade fire.' : 'The dragon discharge system winds the charge into dragon-grade lightning.');
    return R;
  }
  const sp = SPELLS[s.spell];
  const costs = tierCosts(sp);
  const adj = s.mods.adj || 0;
  const tierCost = t => Math.max(0.5, costs[t] + adj);
  let maxT = costs.length - 1;
  if (s.cap != null) maxT = Math.min(maxT, sp.lvl === 0 ? Math.max(0, s.cap === 0 ? 0 : Math.min(3, s.cap)) : Math.max(0, s.cap - sp.lvl));
  if (sp.lvl === 0 && sp.cscale) maxT = Math.min(maxT, s.ctier != null ? s.ctier : 0);   // the engraved pattern caps a cantrip
  if (s.mods.held) maxT = 0;
  const scales = !!(sp.cscale || sp.up || sp.hup || sp.sup || sp.scales || (sp.costs && sp.costs.length > 1));
  if (!scales) maxT = 0;
  let tier = -1; for (let t = 0; t <= maxT; t++) if (tierCost(t) <= mana + 1e-9) tier = t;
  if (tier < 0) return fail(s.instant ? `${sp.name} needs ${tierCost(0)} SP all at once, but only ${mana > 0 && mana < 0.1 ? mana.toFixed(3) : fmt(mana)} SP reaches the matrix in that moment. A Spell Matrix holds nothing, so put a capacitor (or a cell with a bigger output) in front of it` : `${sp.name} needs ${tierCost(0)} SP here, only ${fmt(mana)} reaches the emitter`);
  const cost = tierCost(tier);
  R.cost = cost + (s.mana - mana) ; R.spellCost = cost; R.tier = tier; R.spell = s.spell;
  R.level = sp.lvl === 0 ? 0 : sp.lvl + tier;
  const excess = s.mods.held ? 0 : mana - cost;
  R.excess = excess;
  if (excess > 0.05) {
    const nextUp = tier < maxT && tier + 1 <= costs.length - 1 ? tierCost(tier + 1) : null;
    if (sp.lvl === 0 && sp.cscale && tier === maxT && maxT < 3) R.lines.push(`This matrix has a ${CANTRIP_PATTERNS[maxT].split(' (')[0]} pattern, so ${sp.name} goes no higher than ${CANTRIP_TIER[maxT].replace('as ', '')}; a finer pattern lets it grow further.`);
    if (!scales && !s.mods.held) R.lines.push(`${sp.name} gains nothing from a higher-level slot, so it is always cast at ${sp.lvl === 0 ? 'cantrip level' : ORD[sp.lvl] + ' level'}.`);
    if (s.bleed) R.lines.push(`${fmt(excess)} spare SP vented by the bleed ground.`);
    else R.warn.push(`${fmt(excess)} spare SP turns to heat${excess >= 4 ? ' (the casing cracks on a roll of 1 on a d6)' : ''}${nextUp ? `; ${fmt(nextUp - mana)} more would cast it a level higher` : ''}. A Bleed Ground vents it safely.`);
  }

  // delivery / range
  const r = { level: R.level, tier, up: sp.lvl === 0 ? 0 : tier, dtype: sp.dtype, target: sp.target, range: sp.range,
    dc: 'DC ' + (BASE_DC + (s.mods.lens || 0)), atk: '+' + (BASE_ATK + (s.mods.lens || 0)), save: sp.save, sustain: s.mods.sustain && sp.dur && !s.mods.held && s.mods.sustain.ext > sp.dur ? dur(s.mods.sustain.ext) : '' };
  const elDmg = s.el.find(e => DMG_EL.includes(e));
  if (sp.dtype && elDmg && !sp.rune) { if (elDmg !== sp.dtype) R.lines.push(`The socketed ${elDmg} core turns the damage to ${elDmg}.`); r.dtype = elDmg; }
  else if (!sp.dtype && elDmg && !sp.rune) R.warn.push(`The ${elDmg} essence does nothing to ${sp.name}: it deals no damage to change`);
  const shp = shapeOf(comp.type, p);
  if (shp && shp.kind === 'inner') { r.range = shp.range; r.target = shp.target; r.inner = true; if (+p.repairs > 0) R.lines.push(`Restores ${p.repairs} hit points to the implement each cast.`); }
  if (comp.type === 'arrival') { r.range = 'A point within 5 ft of the implement'; R.lines.push('The effect resolves at a point within 5 feet of the implement.'); }
  if (shp && shp.kind === 'move') return fail('A Thrust Vent can only launch the wielder (feed it a Concussion Rune)');
  // emitters with one job
  if (comp.type === 'display') return fail(`A Display Crystal only shows identity and call data; it can't cast ${sp.name}`);
  if (comp.type === 'mast') return fail(`A Relay Mast is tower equipment; ${sp.name} has to go out through a Wave Antenna, an Uplink or an ordinary emitter`);
  // spells turned the wrong way
  if (shp && shp.kind === 'inner' && sp.dtype && !sp.heal) R.warn.push(p.target === 'pilot' ? `${sp.name} is a damaging spell turned inward on the pilot: it hits the pilot` : `${sp.name} is a damaging spell turned inward: it hits the implement itself`);
  // range: a spell keeps its own delivery; emitters can shorten or redirect it, never stretch touch or self spells
  const rgS = sp.range || '', isTouch = /^touch/i.test(rgS), isSelf = /^self/i.test(rgS);
  const isArea = !isTouch && !isSelf && /each creature|creatures in|radius|sphere|cube|cone|line/i.test(sp.target || '');
  const multi = /creatures|targets/i.test(sp.target || '') && !isArea;
  if (!sp.rune && shp && (shp.kind === 'single' || shp.kind === 'area') && (isTouch || isSelf))
    return fail(isSelf ? `${sp.name} only works on the caster, so the ${def.name} can't ${shp.kind === 'single' ? 'send it anywhere' : 'spread it over an area'}` : `${sp.name} has a range of touch, so the ${def.name} can't ${shp.kind === 'single' ? 'send it anywhere' : 'spread it over an area'}`);
  if (s.mods.touch || (shp && shp.kind === 'touch')) {
    if (sp.rune) r.range = sp.range;
    else { r.range = 'Touch';
      if (isArea) { R.lines.push('Delivered by touch, it goes off where you touch: the full area is centred on you, so you are caught in it too.'); R.warn.push(`The wielder is inside ${sp.name}'s area`); }
      else if (multi) { r.target = 'one creature you touch'; R.lines.push(`The ${def.name} narrows the spell to the creature you touch.`); }
      else if (sp.roll === 'atk' && !isTouch) R.lines.push('Delivered by touch: make a melee spell attack instead of a ranged one.'); } }
  if (shp && shp.kind === 'single' && !sp.rune) { r.range = shp.range;
    if (isArea) R.lines.push(`The ${def.name} fires it as a shell that bursts at a point within ${shp.range}, with its full area.`);
    else if (multi) { r.target = 'one creature'; R.lines.push(`The ${def.name} narrows the spell to one target.`); } }
  if (s.lockTarget && !sp.rune) { const lt = lockCheck(s.lockTarget, r.range); if (lt.fail) return fail(lt.fail); r.target = senseDesc(s.lockTarget); R.lines.push(`Target Lock: aimed at ${senseDesc(s.lockTarget)}.`); }
  if (shp && shp.kind === 'area' && !sp.rune) { r.range = shp.range; r.target = shp.target; if (sp.roll === 'atk') r.areaSave = true; R.lines.push(`The ${def.name} reshapes the spell into ${shp.area}.` + (sp.roll === 'atk' ? ' Spread over an area, the attack roll becomes a Dexterity save: full damage on a failure, half on a success.' : '')); }
  if (s.mods.object) {
    if (!sp.transfer && sp.target && /creature/.test(sp.target)) R.warn.push('Object Targeter on a spell that only affects creatures: it now has no valid target');
    r.target = `one unattended object no bigger than a ${SIZE_NAMES[s.mods.size]}`; r.objectOnly = true;
  }
  const network = comp.type === 'antenna' || comp.type === 'uplink';
  if (network) {
    if (!(sp.wave || (sp.transfer && s.mods.rider))) return fail(sp.transfer ? `${sp.name} can't reach another transponder by teleporting (90 ft range); add a Signal Rider so it rides the wave` : `${sp.name} can't be carried on a mana wave`);
    r.network = true; r.range = comp.type === 'antenna' ? 'about 1 mile' : 'tower network';
    { const d = s.data || {}; R.wave = { type: s.spell === 'message' ? 'call' : sp.transfer ? 'parcel' : 'spell', spell: s.spell, item: sp.transfer ? (ITEMS[ctx.item] || ITEMS.letter).name : null, sender: d.sender ? { id: d.sender.id, name: d.sender.name, race: d.sender.race, age: d.sender.age } : null, recipientId: d.recipientId || null, recipient: d.recipient || null, via: comp.type }; }
  } else if (s.mods.rider) R.warn.push('Signal Rider has no wave to ride (no antenna or uplink after it)');

  // dice
  if (sp.dice) { const n = sp.cscale ? sp.dice[0] * (tier + 1) : sp.dice[0] + (sp.up || 0) * tier; r.dmg = `${n}d${sp.dice[1]}`; }
  if (sp.heal) r.heal = `${sp.heal[0] + (sp.hup || 0) * tier}d${sp.heal[1]}`;
  if (sp.sleepHP) r.sleep = `${sp.sleepHP[0] + sp.sup * tier}d${sp.sleepHP[1]} HP`;

  const lvlTxt = sp.rune ? (tier ? `charge ${tier + 1}` : 'base charge') : sp.lvl === 0 ? (sp.cscale ? `cantrip, ${CANTRIP_TIER[tier]}` : 'cantrip') : `${ORD[R.level]} level${tier ? ` (upcast +${tier})` : ''}`;
  R.title = `${sp.name} — ${lvlTxt}`;
  if (s.mods.held) { const h = s.mods.held; R.lines.push(`Held by the Concentration Core, so the wielder doesn't have to concentrate: this instance costs ${fmt(h.each != null ? h.each : h.upkeep)} mana/s${h.instances > 1 ? ` (${h.instances} instances, ${fmt(h.upkeep)} mana/s for the core)` : ''}.`); R.title += ' (held)'; }
  else if (sp.conc) R.warn.push('Concentration spell: without a Concentration Core the wielder has to concentrate on it');
  if (s.mods.sustain) { const su = s.mods.sustain, d0 = sp.dur || 0;
    if (!d0) R.warn.push(`${sp.name} is instantaneous, so the Sustain Coil has nothing to keep going`);
    else if (s.mods.held) R.warn.push('The Concentration Core already holds this spell, so the Sustain Coil adds nothing');
    else if (su.ext <= d0) R.lines.push(`${sp.name} already lasts ${dur(d0)}, so the Sustain Coil set to ${dur(su.ext)} never needs to recast it.`);
    else { const casts = Math.ceil(su.ext / d0), rate = cost * MANA_PER_SP / d0;
      R.sustain = { coil: su.coil, every: d0, ext: su.ext, casts, rate, total: cost * casts };
      R.lines.push(`Sustain Coil: recast every ${dur(d0)} for up to ${dur(su.ext)}, ${casts} casts at ${fmt(cost)} SP each (${fmt(cost * casts)} SP in all), draining ${rate < 0.1 ? rate.toFixed(3) : fmt(rate)} mana/s while it runs.`); } }
  if (s.mods.clock) { const rr = cost * MANA_PER_SP / s.mods.clock; R.lines.push(`Recast automatically every ${dur(s.mods.clock)}: ${rr < 0.1 ? rr.toFixed(3) : fmt(rr)} mana/s.`); }
  R.text = sp.say(r).replace(/\bwithin Touch\b/g, 'where you touch').replace(/\bat a point where you touch\b/g, 'where you touch').replace(/ within Self \([^)]*\)/g, '');
  if (r.range === 'Touch' && sp.roll === 'atk' && !/^touch/i.test(sp.range || '')) R.text = R.text.replace(/Ranged spell attack/g, 'Melee spell attack');
  if (r.areaSave) R.text = R.text.replace(/(Ranged|Melee) spell attack \([^)]*\)[^;]*; on a hit it deals ([^.]*?) damage/, `Each makes a Dexterity saving throw (${r.dc}), taking $2 damage on a failure, or half as much on a success`);
  if (comp.type === 'ward' || (comp.type === 'inner' && p.target !== 'pilot')) {
    const sec = comp.type === 'inner' ? 'the implement' : ({ whole: 'the whole suit', chest: 'the chest plates', back: 'the back plates', arms: 'the arm plates', legs: 'the leg plates' }[p.section] || 'the plating');
    const WT = { stoneskin: `Hardens ${sec}: resistance to nonmagical bludgeoning, piercing and slashing damage${p.section === 'whole' || comp.type === 'inner' ? '' : ' against blows that land there'}.`,
      shieldoffaith: `A shimmering field over ${sec}: +2 AC.`,
      protenergy: `${sec[0].toUpperCase() + sec.slice(1)} ${p.section === 'whole' || comp.type === 'inner' ? 'has' : 'have'} resistance to ${p.energy} damage.`,
      armorofagathys: `Frost spreads over ${sec}: ${5 * R.level} temporary hit points for 1 hour, and while they last a creature that hits the implement in melee takes ${5 * R.level} cold damage.`,
      shield: `${sec[0].toUpperCase() + sec.slice(1)} flare${p.section === 'whole' || comp.type === 'inner' ? 's' : ''} as a reaction: +5 AC until the start of your next turn, including against the triggering attack, and Magic Missile does nothing.` };
    if (WT[s.spell]) { R.text = WT[s.spell]; R.stats = Object.assign({}, R.stats, { range: 'Self', target: sec }); }
  }
  R.stats = { range: r.range, target: r.target, dmg: r.dmg ? `${r.dmg} ${r.dtype}` : null, heal: r.heal || null,
    roll: r.areaSave ? `Dexterity save ${r.dc} (half)` : sp.roll === 'atk' ? `attack ${r.atk}` : sp.roll === 'save' ? `${sp.save} save ${r.dc}` : sp.roll === 'auto' ? 'auto-hit' : null };

  // ----- situational outcomes from the test bench
  if (s.spell === 'resus' || s.spell === 'jolt') {
    if (s.spell === 'resus') {
      if (ctx.target === 'awake') R.outcome = { ok: false, msg: 'The jolt meets a beating heart: no effect (the target isn\'t at 0 HP). The charge is still spent.' };
      else if (ctx.target === 'dead') R.outcome = { ok: false, msg: 'Nothing to restart: the creature is dead. Stabilising only works on the dying.' };
      else R.outcome = { ok: true, msg: `Heart restarted: the target is at 1 HP with ${tier + 1}d6 temporary HP and stops making death saves.` };
    } else R.outcome = { ok: false, msg: `The target takes ${tier + 1}d6 lightning damage instead (a creature at 0 HP takes a failed death save).` };
  }
  if (sp.transfer && s.mods.object) {
    const it = ITEMS[ctx.item];
    const blocks = [];
    if (it.creature) blocks.push('Object Targeter: living creatures can\'t be sent');
    if (it.size > s.mods.size) blocks.push(`Object Targeter: ${it.name.toLowerCase()} is bigger than a ${SIZE_NAMES[s.mods.size]}`);
    if (it.harmful && (s.filters || []).includes('harmful')) blocks.push('Contraband Ward: harmful item refused');
    if (it.magic && (s.filters || []).includes('magic')) blocks.push('Arcane Sieve: magic items go by familiar post');
    if (blocks.length) R.outcome = { ok: false, msg: 'Refused before sending — ' + blocks.join('; ') + '. Nothing leaves the transponder.' };
    else {
      if (it.harmful) R.warn.push('A harmful item went through: no Contraband Ward fitted');
      if (it.magic) R.warn.push('A magic item went through: no Arcane Sieve fitted');
      R.outcome = route(comp, s, ctx, lib, it);
    }
  } else if (sp.transfer && network) {
    R.outcome = { ok: false, msg: 'A creature-targeting transfer on the network is refused: fit an Object Targeter.' };
  }
  if (s.spell === 'message' && network) {
    if (s.data && s.data.addressed && s.data.noRecipient) R.outcome = { ok: false, msg: 'No one to call: the package has no recipient. Wire a Database of contacts into the encoder\'s to pin.' };
    else if (comp.type === 'uplink') R.outcome = { ok: false, msg: 'Towers carry packages, not live calls.' };
    else if (ctx.linked) R.outcome = { ok: true, msg: `Calling ${(s.data && s.data.addressed && s.data.recipient) || 'the recipient'} on the local wave.` };
    else if (ctx.recipient === 'local') R.outcome = { ok: true, msg: `Line open with ${(s.data && s.data.addressed && s.data.recipient) || 'the recipient'}${s.mods.sustain && s.mods.sustain.ext > 6 ? `: a live two-way call for up to ${dur(s.mods.sustain.ext)}` : ' for one message and reply'}.` };
    else if (ctx.recipient === 'unknown') R.outcome = { ok: false, msg: 'No transponder answers to that signature.' };
    else R.outcome = { ok: false, msg: 'No answer: the recipient is beyond the 1-mile local wave. Calls don\'t route through towers.' };
  }
  return R;
}

function route(comp, s, ctx, lib, it) {
  if (ctx.linked && !(s.data && s.data.addressed && s.data.noRecipient)) { const who0 = (s.data && s.data.addressed && s.data.recipient) || 'the recipient';
    return { ok: true, msg: comp.type === 'uplink' ? `Handed to the nearest tower for ${who0}.` : `Broadcast on the local wave for ${who0}.` }; }
  if (s.data && s.data.addressed && s.data.noRecipient) return { ok: false, msg: comp.type === 'uplink' ? 'The tower can\'t route a package with no recipient, so it is held as undeliverable. Wire a Database of contacts into the encoder\'s to pin.' : 'The package has no recipient, so no transponder accepts it. Wire a Database of contacts into the encoder\'s to pin.' };
  const who = (s.data && s.data.addressed && s.data.recipient) || 'the recipient';
  if (comp.type === 'antenna') {
    if (ctx.recipient === 'local') return { ok: true, msg: `${it.name} rides the local wave and arrives beside ${who}'s transponder. No extra cost for distance.` };
    return { ok: false, msg: `${who} isn't on the local wave, and there's no fallback route, so the package bounces back. Add a Fallback Router and a Tower Uplink.` };
  }
  if (comp.type === 'uplink') {
    if (ctx.recipient === 'local') return { ok: true, msg: `Sent through the tower even though ${who} was close (a router would have kept it local).` };
    const tw = findTower(lib);
    if (!tw) return { ok: false, msg: 'The uplink has no transfer tower to talk to. Build one in the library (the "Transfer Tower" example).' };
    if (!tw.ok) return { ok: false, msg: `Tower "${tw.name}" is down: ${tw.why}` };
    const t = tw.tower;
    if (!t.scanner) return { ok: false, msg: `Tower "${tw.name}" has no Signature Scanner, so the package sits unread in its buffer.` };
    if (it.harmful && t.filters.includes('harmful')) return { ok: false, msg: `Tower "${tw.name}"'s Contraband Ward impounds the ${it.name.toLowerCase()}.` };
    if (it.magic && t.filters.includes('magic')) return { ok: false, msg: `Tower "${tw.name}"'s Arcane Sieve holds the ${it.name.toLowerCase()} for familiar post.` };
    if (ctx.recipient === 'unknown') return { ok: false, msg: `Tower "${tw.name}" can't find that signature anywhere on the network; the package is held as undeliverable.` };
    if (ctx.recipient === 'city') {
      if (t.reach !== 'city') return { ok: false, msg: `Tower "${tw.name}" only reaches its district; ${who} is out of reach.` };
      return { ok: true, msg: `Uplinked to tower "${tw.name}", which scans ${who}'s signature and rebroadcasts it across the city to their transponder.` };
    }
    if (ctx.recipient === 'remote') {
      if (!t.link) return { ok: false, msg: `Tower "${tw.name}" isn't linked to other cities, so the package is held at the tower.` };
      return { ok: true, msg: `Uplinked to tower "${tw.name}", passed tower-to-tower to ${who}'s city, scanned and delivered to their transponder.` };
    }
  }
  return { ok: true, msg: 'Delivered.' };
}

function findTower(lib) {
  if (!lib) return null;
  for (const b of lib) {
    if (!b.comps.some(c => c.type === 'mast')) continue;
    const r = run(b, {}, defaultCtx(), null);
    const m = r.results.find(x => x.kind === 'mast' && x.tower);
    if (!m) { const bad = r.results.find(x => x.kind === 'mast'); return { ok: false, name: b.name, why: bad ? bad.fail : 'the relay mast has no power' }; }
    return { ok: m.ok, name: b.name, tower: m.tower, why: m.fail };
  }
  return null;
}

// ---------------------------------------------------------------- functions & sheet
function usesFor(srcIds, sources) {
  let best = null;
  for (const id of srcIds) {
    const s = sources[id]; if (!s) continue;
    let u = null;
    if (s.kind === 'cap') {
      if (s.rate === Infinity) u = { n: Infinity, txt: 'unlimited (grid fed)' };
      else if (s.rate > 0) {
        const t = s.size * MANA_PER_SP / s.rate;
        if (s.bank) {
          const banked = Math.floor(s.bank / s.size + 1e-9);
          u = { n: banked, txt: `refills in ${dur(t)} · ${banked} uses banked in the cell (cell refills in ${dur(s.bank * MANA_PER_SP / (s.bankFill || 1e-9))})` };
        } else u = { n: 86400 / t, txt: `refills in ${dur(t)}` };
        if (s.stored) { u.txt += ` (+${Math.floor(s.stored / s.size)} from cores)`; }
      } else if (s.stored) { const n = Math.floor(s.stored / s.size); u = { n, txt: `${n} total (core bank, then replace the core)` }; }
      else u = { n: 0, txt: 'never charges' };
    } else if (s.kind === 'slot') u = s.max === 1 ? { n: s.charges, txt: `Charge Cells of ${s.size} SP; they empty on a short rest` } : { n: s.charges, txt: `${s.charges} of ${s.max} charges stored (${s.size} SP each); empties on a short rest` };
    else if (s.kind === 'latch') {
      if (s.supply === Infinity) u = { n: Infinity, txt: `held indefinitely (grid fed) · ${fmt(s.upkeep)} mana/s` };
      else if (s.bank && s.bankFill < s.upkeep) u = { n: Infinity, txt: `held for about ${dur(s.bank * MANA_PER_SP / (s.upkeep - s.bankFill))} on the cell, then it drops (${fmt(s.upkeep)} mana/s against ${fmt(s.bankFill)} mana/s coming in)` };
      else u = { n: Infinity, txt: `held indefinitely · ${fmt(s.upkeep)} mana/s running cost` };
    }
    else if (s.kind === 'intake') u = { n: Infinity, txt: 'always on (crystal trickle)', trickle: true };
    else if (s.kind === 'battery') u = s.fill > 0 ? { n: Math.floor(s.cap), txt: `about ${Math.floor(s.cap)} SP banked in the cell (refills in ${dur(s.cap * MANA_PER_SP / s.fill)})` } : { n: Infinity, txt: 'always on (cell)' };
    else if (s.kind === 'grid') u = { n: Infinity, txt: 'unlimited (grid fed)' };
    else if (s.kind === 'core') { const n = Math.floor(s.stored / s.pulse); u = { n, txt: `${n} total, then the core is spent` }; }
    else if (s.kind === 'wielder') u = { n: Infinity, txt: s.spend <= 0.5 ? 'unlimited and free: a cantrip-level draw the wielder doesn\'t notice' : `unlimited, costs the wielder ${s.spend} spell points each` };
    if (u && (!best || u.n < best.n)) best = u;
  }
  const lat = srcIds.map(id => sources[id]).find(x => x && x.kind === 'latch');
  if (lat && best) { const L = lat; best = { n: Infinity, txt: L.supply === Infinity ? `held indefinitely (grid fed) · ${fmt(L.upkeep)} mana/s` : L.bank && L.bankFill < L.upkeep ? `held for about ${dur(L.bank * MANA_PER_SP / (L.upkeep - L.bankFill))} on the cell, then it drops (${fmt(L.upkeep)} mana/s needed, ${fmt(L.bankFill)} coming in)` : `held indefinitely · ${fmt(L.upkeep)} mana/s running cost (${fmt(L.bankFill || L.supply)} mana/s coming in)` }; }
  return best || { n: 0, txt: 'no power source' };
}

// how long the power behind a Sustain Coil can keep its recasts going
function sustainHold(su, srcIds, sources) {
  const need = su.rate; let best = null;
  for (const id of srcIds) { const s = sources[id]; if (!s) continue; let h = null;
    if (s.kind === 'grid' || s.rate === Infinity) h = { full: true };
    else if (s.kind === 'cap') {
      if (s.rate + 1e-9 < need) h = { full: false, txt: `needs ${fmt(need)} mana/s to keep recasting but only ${fmt(s.rate)} mana/s reaches the capacitor, so it drops after the first cast` };
      else if (s.bank) h = s.bankFill >= need ? { full: true } : { full: false, secs: s.bank * MANA_PER_SP / (need - (s.bankFill || 0)) };
      else h = { full: true };
    } else if (s.kind === 'battery') h = (s.fill || 0) >= need ? { full: true } : { full: false, secs: s.cap * MANA_PER_SP / (need - (s.fill || 0)) };
    else if (s.kind === 'intake') h = s.rate >= need ? { full: true } : { full: false, txt: `needs ${fmt(need)} mana/s but the crystal only makes ${fmt(s.rate)} mana/s, so it drops after the first cast` };
    else if (s.kind === 'wielder') h = { full: false, txt: `each recast costs the wielder ${s.spend} spell points` };
    if (h && (!best || (best.full && !h.full) || (!h.full && !best.full && (h.secs || 0) < (best.secs || 0)))) best = h; }
  if (!best) return null;
  if (best.full) return { full: true, txt: `the power keeps it going the full ${dur(su.ext)}` };
  if (best.secs != null) { if (best.secs >= su.ext) return { full: true, txt: `the cell keeps it going the full ${dur(su.ext)}` }; return { full: false, secs: best.secs, txt: `the cell only keeps it going for about ${dur(best.secs)} of the ${dur(su.ext)}, then it drops` }; }
  return { full: false, txt: best.txt };
}

// ---------------------------------------------------------------- live simulation (mana over time)
const CONSUME = { idrune: 0.02, receiver: 0.05, display: 0.02, scanner: 0 };
const DISSIPATE = 1;          // mana/s of heat the Bleed Ground sheds on its own (no other part sheds heat)
const MULTI_HEAT = 25;        // heat each Charge Cell takes per extra cell filled by the same activation (or in the same 6 s by a steady line)
const CRACK_AT = 180;         // mana of stored heat (3 SP) that cracks a part
function Live(board, ctx, lib) {
  this.lib = lib || []; this.starved = {};
  this.board = flatten(board, this.lib); this.ctx = cleanCtx(ctx);
  this.used = { run: 0, cast: 0, wielder: 0, free: 0 };   // mana spent: running parts, spells from stored mana, and SP the wielder paid
  this.learned = {}; this.pending = []; this.events = []; this.ids = {}; this.outbox = []; this.inbox = [];
  this.counts = {}; this.seq = {}; this.tripT = {}; this.unstable = {}; this.attCell = {}; this.frozenCool = {};
  this.t = 0; this.dragonHeat = {}; this.cooled = {}; this.cooledBy = {}; this.phase = {}; this.fires = {}; this.lastFire = {}; this.runT = {}; this.held = {}; this.dropped = {}; this.upkeepPaid = {}; this.lastAdd = {}; this.store = {}; this.heat = {}; this.cracked = {}; this.flow = {}; this.inRate = {}; this.vent = {}; this.hotRate = {};
  for (const c of cleanBoard(this.board).comps) { const p = cleanParams(c.type, c.params); if (c.type === 'core') this.store[c.id] = coreSP(p) * MANA_PER_SP; if (c.type === 'slot' || c.type === 'ccell') this.store[c.id] = 0; if (c.type === 'cap' || c.type === 'battery') this.store[c.id] = this.capacity(c); }
}
Live.prototype.capacity = function (c) { const p = cleanParams(c.type, c.params); return c.type === 'ccell' ? +p.size * MANA_PER_SP : c.type === 'slot' ? +p.size * Math.max(1, +p.max) * MANA_PER_SP : c.type === 'cap' ? +p.size * MANA_PER_SP : c.type === 'battery' ? +p.cap * MANA_PER_SP : c.type === 'core' ? coreSP(p) * MANA_PER_SP : 0; };
Live.prototype.graph = function () {
  // running costs of clocks and modules come from a static run of the board
  this.rate = {}; this.starved = this.starved || {}; this.items = {}; this.up = {}; this.spellOf = {}; this.autoHold = {};
  try { const r = run(this.board, {}, Object.assign({}, this.ctx), this.lib); for (const x of r.costs) if (x.id) { const c = this.board.comps.find(q => q.id === x.id); if (c && (c.type === 'clock' || c.type === 'module' || c.type === 'coil' || c.type === 'phial' || c.type === 'warmsup' || c.type === 'coolsup' || c.type === 'cryolock')) this.rate[x.id] = (this.rate[x.id] || 0) + x.rate; if (c && c.type === 'module') this.items[x.id] = x.items || []; }
    this.unstable = {}; this.attCell = {}; this.frozenCool = {}; this.scanRate = {}; for (const [cid, st] of Object.entries(r.status)) { if (st.unstable) this.unstable[cid] = st.unstable; if (st.attunedCell) this.attCell[cid] = st.attunedCell; if (st.frozen) this.frozenCool[cid] = true; if (st.steady && st.scanHeat) this.scanRate[cid] = st.scanHeat / 6; }
    for (const [cid, st] of Object.entries(r.status)) if (st.up != null) { this.up[cid] = st.up; this.spellOf[cid] = st.spell; if (st.autoHold) this.autoHold[cid] = true; } } catch (e) {}
  const b = cleanBoard(this.board), comps = {}; b.comps.forEach(c => comps[c.id] = c);
  this.crystal = firstCrystal(b);
  const wires = b.wires.filter(w => comps[w.from[0]] && comps[w.to[0]]);
  const outW = {}, inDeg = {}; b.comps.forEach(c => inDeg[c.id] = 0);
  const coolW = w => isCoolPin(comps[w.from[0]], w.from[1]);
  for (const w of wires) { (outW[w.from[0]] = outW[w.from[0]] || []).push(w); if (!coolW(w)) inDeg[w.to[0]]++; }
  const order = [], q = b.comps.filter(c => !inDeg[c.id]).map(c => c.id), d = Object.assign({}, inDeg);
  while (q.length) { const id = q.shift(); order.push(id); for (const w of outW[id] || []) if (!coolW(w) && --d[w.to[0]] === 0) q.push(w.to[0]); }
  // every part a cooler reaches, directly or through Cooling Junctions
  const adj = {}; for (const w of wires) if (coolW(w) && isCoolPin(comps[w.to[0]], w.to[1])) { (adj[w.from[0]] = adj[w.from[0]] || []).push(w.to[0]); (adj[w.to[0]] = adj[w.to[0]] || []).push(w.from[0]); }
  const coolT = {}; for (const c of b.comps) if (c.type === 'cooler') { const seen = new Set([c.id]), st = [c.id]; while (st.length) { const u = st.pop(); for (const v of adj[u] || []) if (!seen.has(v)) { seen.add(v); st.push(v); } } coolT[c.id] = [...seen].filter(x => COOLABLE.includes(comps[x].type)); }
  return { comps, outW, order, coolT };
};
Live.prototype.step = function (dt) {
  if (!(dt > 0)) return;
  const { comps, outW, order, coolT } = this.g || (this.g = this.graph());
  const P = id => comps[id].params; // already cleaned when the graph was built
  const ctx = this.ctx, self = this;
  // demand (mana/s each part could take right now), computed back to front
  const dem = {};
  this.cooledBy = {};
  const kids = (id, port) => (outW[id] || []).filter(w => !port || w.from[1] === port);
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i], c = comps[id], t = c.type, p = P(id);
    const childDem = port => kids(id, port).reduce((a, w) => a + (dem[w.to[0]] || 0), 0);
    let v = 0;
    if (this.cracked[id]) v = 0;
    else if (t === 'breaker' && this.tripT[id] != null && this.t - this.tripT[id] < +p.reset) v = 0;
    else if (t === 'cap' || t === 'battery' || t === 'slot' || t === 'ccell') v = Math.max(0, this.capacity(c) - this.store[id]) / dt;
    else if (t === 'bleed') v = childDem();
    else if (isDragon(t)) v = childDem('out') / (QMULT[p.quality] || 8);
    else if (t === 'cooler') { const tg = coolT[id] || []; v = tg.some(u => (this.heat[u] || 0) > 1e-9 || (this.dragonHeat[u] || 0) > 1e-9) ? (+p.size || 1) * (this.frozenCool[id] ? 2 / 3 : 1) : 0; }
    else if (isMatrix(t)) v = kids(id).some(w => w.to[1] === 'set') ? 0 : 1e6;
    else if (isTrig(t) || COMP[t].emitter || ['router', 'sorter', 'sigmatch', 'matrix', 'cmatrix', 'resus', 'discharge', 'frostrune', 'flamerune', 'and', 'concussion'].includes(t)) v = 0;
    else if (t === 'lock') v = ctx.bonded ? childDem() : 0;
    else if (t === 'latch' || t === 'relay') v = (this.held[id] || this.autoHold[id]) ? (t === 'relay' ? 0 : (this.up[id] != null ? this.up[id] : (+p.upkeep || 0))) + childDem('out') : 0;
    else if (this.rate[id] != null) v = this.rate[id];
    else if (CONSUME[t] != null) v = CONSUME[t];
    else if (COMP[t].cat === 'Power') v = 0;
    else v = childDem();
    dem[id] = v;
  }
  const inflow = {}; const sent = {};
  const send = (id, port, amt, byDemand) => {
    const ws = kids(id, port); if (!ws.length || amt <= 0) return amt;
    let shares;
    if (comps[id].type === 'splitter') { const r = P(id).ratio / 100; shares = ws.map(w => (w.from[1] === 'a' ? r : 1 - r) / ws.filter(x => x.from[1] === w.from[1]).length); }
    else {
      // fill what each branch can take first, then spread any remainder evenly (that remainder becomes heat downstream)
      const cap = ws.map(w => Math.min(dem[w.to[0]] || 0, 1e9) * dt); const tot = cap.reduce((a, b) => a + b, 0);
      const given = tot > 0 ? cap.map(c => Math.min(c, amt * c / tot)) : ws.map(() => 0);
      const rest = byDemand ? 0 : amt - given.reduce((a, b) => a + b, 0);
      shares = given.map(g => (g + rest / ws.length) / amt);
    }
    ws.forEach((w, i) => { const a = amt * shares[i]; if (a <= 0) return; inflow[w.to[0]] = (inflow[w.to[0]] || 0) + a; sent[w.id] = (sent[w.id] || 0) + a; });
    return 0;
  };
  const left = {};
  for (const id of order) {
    const c = comps[id], t = c.type, p = P(id); const I = inflow[id] || 0; let extra = 0;
    if (this.cracked[id]) { extra = I; }
    else if (t === 'intake' || t === 'proto') { if (id === this.crystal) send(id, 'out', (t === 'proto' ? (+p.rate || 0) : crystalRate(p)) * dt); }
    else if (t === 'modin') { if ((p.pin || 'in') === 'in') { const want = kids(id, 'out').reduce((a, w) => a + Math.min(dem[w.to[0]] || 0, 1e6), 0); send(id, 'out', Math.min(+p.test || 100, want) * dt, true); } }
    else if (this.rate[id] != null && (t === 'clock' || t === 'module' || t === 'coil' || t === 'phial')) { const need = this.rate[id] * dt; this.starved[id] = I + 1e-9 < need * 0.99; extra = Math.max(0, I - need); this.used.run += Math.min(I, need);
      if (!this.starved[id] && I > 1e-12) {
        if (t === 'module') this.runT[id] = (this.runT[id] || 0) + dt;
        if (t === 'clock') { const iv = +p.interval || 6; this.phase[id] = (this.phase[id] == null ? iv : this.phase[id]) + dt; while (this.phase[id] >= iv) { this.phase[id] -= iv; this.fires[id] = (this.fires[id] || 0) + 1; this.lastFire[id] = this.t; } } } }
    else if (t === 'latch' || t === 'relay') {
      const up = t === 'relay' ? 0 : (this.up[id] != null ? this.up[id] : (+p.upkeep || 0));
      if (!this.held[id] && this.autoHold[id] && I + 1e-9 >= up * dt * 0.999) { this.held[id] = true; delete this.dropped[id]; }
      if (!this.held[id]) extra = I;
      else { const need = up * dt; if (I + 1e-9 < need * 0.999) { this.held[id] = false; this.dropped[id] = this.t; extra = I; }
        else { this.used.run += need; const rest = I - need; const want = kids(id, 'out').reduce((a, w) => a + Math.min(dem[w.to[0]] || 0, 1e6), 0); const give = Math.min(rest, want * dt); send(id, 'out', give, true); extra = rest - give; this.upkeepPaid[id] = up; } }
    }
    else if (t === 'grid') { const want = kids(id, 'out').reduce((a, w) => a + Math.min(dem[w.to[0]] || 0, 1e6), 0); send(id, 'out', want * dt, true); }
    else if (t === 'core') { const want = kids(id, 'out').reduce((a, w) => a + Math.min(dem[w.to[0]] || 0, 1e6), 0); const out = Math.min(this.store[id], 30 * dt, want * dt); this.store[id] -= out; send(id, 'out', out, true); }
    else if (t === 'wielder') {}
    else if (t === 'cap' || t === 'slot' || t === 'ccell') { const room = this.capacity(c) - this.store[id]; const take = Math.min(room, I); this.store[id] += take; extra = I - take;
      if (t === 'ccell' && room > 1e-6 && take >= room - 1e-6) { // a steady line just topped this cell up
        this.fillT = this.fillT || {}; const win = Object.keys(this.fillT).filter(k => k !== id && this.t - this.fillT[k] < 6 && !this.cracked[k]);
        if (win.length) { const h = MULTI_HEAT * win.length; for (const k of win) this.heat[k] = (this.heat[k] || 0) + MULTI_HEAT; extra += h; this.multiHeat = { t: this.t, n: win.length + 1, heat: h, ids: win.concat(id) }; }
        this.fillT[id] = this.t; }
      if (t === 'ccell' && take > 1e-9) this.lastAdd[id] = this.t;
      if ((t === 'slot' || t === 'ccell') && p.decay && p.decay !== 'none' && this.store[id] > 0 && this.t - (this.lastAdd[id] || 0) > +p.decay) this.store[id] = 0;
      if (t === 'ccell' && this.unstable[id] && this.store[id] > 0 && this.t - (this.lastAdd[id] || 0) > UNSTABLE_AFTER) { this.store[id] = 0; this.leaked = this.leaked || {}; this.leaked[id] = this.t; } }
    else if (t === 'battery') {
      const att = this.attCell && this.attCell[id]; const keep = att ? I * (1 - CELL_ATT_LOSS) : I;
      const room = this.capacity(c) - this.store[id]; const take = Math.min(room, keep); this.store[id] += take; extra = I - take;
      if (att && this.store[id] > 0) { const d = Math.min(this.store[id], CELL_ATT_DRAIN * dt); this.store[id] -= d; extra += d; }
      const want = kids(id, 'out').reduce((a, w) => a + Math.min(dem[w.to[0]] || 0, 1e6), 0);
      const out = Math.min(this.store[id], +p.flow * dt, want * dt); this.store[id] -= out; send(id, 'out', out, true);
    }
    else if (isDragon(t)) { const mult = QMULT[p.quality] || 8; send(id, 'out', I * mult); extra = heatShare(p.quality) * (mult - 1) * I; this.dragonHeat[id] = extra / dt; }
    else if (t === 'cooler') { const fz = !!this.frozenCool[id]; const tg = coolT[id] || []; const avail = tg.reduce((a, u) => a + (this.heat[u] || 0), 0); const r = Math.min((+p.size || 1) * (fz ? 2 : 1) * dt, avail, I * (fz ? 3 : 1));
      for (const u of tg) { const take = r > 0 && avail > 0 ? r * (this.heat[u] || 0) / avail : 0; this.heat[u] = Math.max(0, (this.heat[u] || 0) - take); this.cooledBy[u] = (this.cooledBy[u] || 0) + take / dt; }
      this.cooled[id] = r / dt; this.used.run += fz ? r / 3 : r; /* unused power is dumped harmlessly */ }
    else if (t === 'smartsplit') {
      const da = kids(id, 'a').reduce((a, w) => a + Math.min(dem[w.to[0]] || 0, 1e6), 0) * dt, db = kids(id, 'b').reduce((a, w) => a + Math.min(dem[w.to[0]] || 0, 1e6), 0) * dt;
      let ga, gb; if (p.mode === 'a') { ga = Math.min(I, da); gb = Math.min(I - ga, db); } else { const tot = da + db; ga = tot > 0 ? Math.min(da, I * da / tot) : 0; gb = tot > 0 ? Math.min(db, I * db / tot) : 0; }
      send(id, 'a', ga, true); send(id, 'b', gb, true); extra = (I - ga - gb) + SMART_HEAT * (ga + gb); }
    else if (t === 'breaker') { if (I / dt > +p.line + 1e-9) this.tripT[id] = this.t; send(id, 'out', I, true); }
    else if (t === 'bleed') { const want = kids(id, 'out').reduce((a, w) => a + Math.min(dem[w.to[0]] || 0, 1e6), 0); const pass = Math.min(I, want * dt); send(id, 'out', pass, true); this.vent[id] = (I - pass) / dt; }
    else if (t === 'lock' && !ctx.bonded) { extra = I; }
    else if (CONSUME[t] != null) { extra = Math.max(0, I - CONSUME[t] * dt); }
    else if (isTrig(t) || COMP[t].emitter || ['router', 'sorter', 'sigmatch', 'matrix', 'cmatrix', 'resus', 'discharge', 'frostrune', 'flamerune', 'and', 'concussion'].includes(t)) { extra = I; }
    else if (t === 'cjunction') { extra = 0; }
    else { const outs = pinsOf(c).outs; if (outs.length && kids(id).length) { for (const o of outs) send(id, o, I * (outs.length > 1 && t !== 'splitter' ? 1 / outs.length : 1)); if (t === 'splitter') {} } else extra = I; }
    if (t === 'splitter' && I > 0 && !this.cracked[id]) {}
    this.inRate[id] = I / dt;
    // heat
    if (this.scanRate && this.scanRate[id]) extra += this.scanRate[id] * dt;
    const h0 = this.heat[id] || 0; const h = Math.max(0, h0 + extra - (t === 'bleed' ? DISSIPATE * dt : 0));
    this.heat[id] = h; this.hotRate[id] = extra / dt;
    if (h >= CRACK_AT && !this.cracked[id]) this.cracked[id] = this.t + dt;
  }
  // splitter: forward in its own branch above handled by send() via generic outs
  for (const w of this.board.wires) this.flow[w.id] = (sent[w.id] || 0) / dt;
  this.t += dt;
  if (this.pending.length) { const due = this.pending.filter(x => x.due <= this.t + 1e-6); this.pending = this.pending.filter(x => x.due > this.t + 1e-6);
    for (const x of due) { const save = this.ctx; this.ctx = Object.assign({}, save, { inType: 'reply', inReply: { id: x.id } }); let f = null; try { f = this.fire('__in', this.lib); } finally { this.ctx = save; } if (f) this.events.push({ t: this.t, name: `Tower reply about ${x.id}`, results: f.results, run: f.run }); } }
  this.drainInbox();
};
// waves from another implement (a linked live run) that have arrived by now
Live.prototype.deliver = function (pkt, delay) { this.inbox.push({ due: this.t + (delay || 0), pkt: cleanPacket(pkt) }); };
Live.prototype.drainInbox = function () {
  if (!this.inbox.length) return []; const due = this.inbox.filter(x => x.due <= this.t + 1e-6); this.inbox = this.inbox.filter(x => x.due > this.t + 1e-6); const got = [];
  for (const x of due) { const k = x.pkt; const save = this.ctx; this.ctx = Object.assign({}, save, { inType: k.type === 'call' || k.type === 'parcel' ? k.type : k.type === 'beacon' ? 'beacon' : 'signal', inPacket: k }); let f = null;
    try { f = this.board.comps.some(c => c.type === 'receiver') ? this.fire('__in', this.lib) : null; } finally { this.ctx = save; }
    const who = k.sender ? `${k.sender.name} (${k.sender.id})` : 'an unknown device';
    const ev = { t: this.t, name: k.type === 'beacon' ? `Beacon from ${who}` : `${k.type[0].toUpperCase() + k.type.slice(1)} from ${who}`, pkt: k, results: f ? f.results : [{ ok: false, title: 'Not heard', fail: 'This implement has no Wave Receiver' }], run: f ? f.run : null, incoming: true };
    this.events.push(ev); got.push(ev); }
  return got;
};
// Implements running live side by side. Each has a place: 'a' and 'b' are two areas of the same city, 'c' is
// another city. Antennas reach the same area; uplinks go to a linked tower in the same city (its mast decides how far
// it rebroadcasts), or to the library's tower if none is linked. Each wave is heard once per implement.
const LINK_DIST = ['local', 'city', 'remote'], LINK_PLACES = ['a', 'b', 'c'];
let PKT_SEQ = 0;
function LiveLink(boards, opts) {
  opts = opts || {}; this.lib = Array.isArray(opts.lib) ? opts.lib : [];
  const dist = LINK_DIST.includes(opts.dist) ? opts.dist : 'local', dp = { local: ['a', 'a'], city: ['a', 'b'], remote: ['a', 'c'] }[dist];
  const ctxs = opts.ctxs || [], places = opts.places || [], copies = opts.copyIds || [];
  this.sides = boards.map((b, i) => { const L = new Live(b, Object.assign({}, ctxs[i] || {}, { recipient: 'local', linked: true }), this.lib);
    L.name = opts.names && opts.names[i] || (b && b.name) || `Implement ${i + 1}`; L.place = LINK_PLACES.includes(places[i]) ? places[i] : (dp[i] || 'a');
    L.copyIds = Object.assign({}, copies[i] || {}); L.seen = new Set(); return L; });
  this.t = 0; this.log = []; this.nextRound = 0; this.towerMemo = null;
}
Object.defineProperty(LiveLink.prototype, 'dist', { get() { const p = this.sides.map(L => L.place); return p[0] === p[1] ? 'local' : (p[0] === 'c') !== (p[1] === 'c') ? 'remote' : 'city'; },
  set(v) { const dp = { local: ['a', 'a'], city: ['a', 'b'], remote: ['a', 'c'] }[v]; if (dp) this.sides.forEach((L, i) => { if (i < 2) L.place = dp[i]; }); } });
const cityOf = p => p === 'c' ? 2 : 1;
LiveLink.prototype.liveCtx = function (L) { return Object.assign({}, L.ctx, { live: { store: L.store, held: L.held, heat: L.heat, counts: L.counts, seq: L.seq, tripped: {}, learned: L.learned, ids: L.ids, copyIds: L.copyIds } }); };
LiveLink.prototype.towerOf = function (i) {
  // a linked implement is a tower if its relay mast is online
  if (!this.towerMemo || this.towerMemo.t !== this.t) this.towerMemo = { t: this.t, v: {} };
  if (this.towerMemo.v[i] !== undefined) return this.towerMemo.v[i];
  let tw = null; const L = this.sides[i];
  if (L.board.comps.some(c => c.type === 'mast')) { try { const an = analyse(L.board, this.liveCtx(L), this.lib); const r = an.passive.results.find(x => x.ok && x.tower); if (r) tw = r.tower; } catch (e) {} }
  return this.towerMemo.v[i] = tw;
};
LiveLink.prototype.reach = function (from, pkt) {
  // who hears a wave from implement `from`: [{to, delay}] plus the route it took
  const L = this.sides[from], out = [], others = this.sides.map((x, j) => j).filter(j => j !== from);
  if (pkt.via === 'antenna' || pkt.type === 'beacon') { for (const j of others) if (this.sides[j].place === L.place) out.push({ to: j, delay: 0 });
    return { to: out, why: out.length ? null : 'No other implement is in this area (the local wave reaches about 1 mile)' }; }
  if (pkt.via === 'uplink') {
    if (!pkt.recipientId) return { to: [], why: 'Towers only route packages with a recipient' };
    const delay = 6 - (this.t % 6) || 6;
    const towers = others.filter(j => this.towerOf(j) && cityOf(this.sides[j].place) === cityOf(L.place));
    if (towers.length) { const T = towers[0], tw = this.towerOf(T), TP = this.sides[T].place, name = this.sides[T].name;
      if (!tw.scanner) return { to: [], why: `${name} has no Signature Scanner, so the package sits unread`, via: T };
      for (const j of others) { if (j === T) continue; const P = this.sides[j].place;
        const ok = P === TP || (tw.reach === 'city' && cityOf(P) === cityOf(TP)) || (tw.link && cityOf(P) !== cityOf(TP));
        if (ok) out.push({ to: j, delay }); }
      return { to: out, via: T, why: out.length ? null : `${name} can't reach any other implement from where it is` }; }
    const tw = findTower(this.lib); if (!tw || !tw.ok) return { to: [], why: tw ? `Tower "${tw.name}" is down` : 'No tower is linked or in the library' };
    const t = tw.tower;
    for (const j of others) { const P = this.sides[j].place; const ok = cityOf(P) !== cityOf(L.place) ? t.link : (P === L.place || t.reach === 'city'); if (ok) out.push({ to: j, delay }); }
    return { to: out, why: out.length ? null : `Tower "${tw.name}" can't reach any other implement` }; }
  return { to: [], why: 'Not sent on the network' };
};
LiveLink.prototype.exchange = function () {
  this.sides.forEach((L, i) => {
    for (const o of L.outbox.splice(0)) { const pkt = Object.assign({}, o.pkt); pkt.pid = pkt.pid || `${i}.${++PKT_SEQ}`;
      const rc = o.ok ? this.reach(i, pkt) : { to: [], why: o.why };
      const e = { t: this.t, from: i, to: rc.to.map(x => x.to), via: rc.via != null ? rc.via : null, pkt, ok: rc.to.length > 0, why: rc.why || null, fn: o.fn };
      this.log.push(e); for (const x of rc.to) { const Y = this.sides[x.to]; if (Y.seen.has(pkt.pid)) continue; Y.seen.add(pkt.pid); Y.deliver(pkt, x.delay); } } });
  if (this.log.length > 600) this.log.splice(0, this.log.length - 600);
};
LiveLink.prototype.beacons = function () {
  // antennas with a powered ID line announce it once a round
  this.sides.forEach(L => { let an; try { an = analyse(L.board, this.liveCtx(L), this.lib); } catch (e) { return; }
    for (const c of L.board.comps) if (c.type === 'idrune') { const st = an.passive.status[c.id] || {}; if (st.resetId) delete L.ids[c.id]; else if (st.setId) L.ids[c.id] = st.setId; }
    for (const r of an.passive.results) if (r.ok && r.wave && r.wave.type === 'beacon') L.outbox.push({ t: L.t, pkt: Object.assign({ pid: `b${++PKT_SEQ}` }, r.wave), ok: true, fn: 'Beacon' }); });
};
// the IDs an implement answers to right now (learned, copy or engraved), for routers deciding what is local
LiveLink.prototype.idsOf = function (L) { const out = [];
  for (const c of L.board.comps) if (c.type === 'idrune') { const p = cleanParams('idrune', c.params);
    const v = Object.prototype.hasOwnProperty.call(L.ids, c.id) ? L.ids[c.id] : L.copyIds[c.id] ? L.copyIds[c.id] : p.kind === 'device' ? { id: deviceId(String(p.serial || '').trim() || `${L.board.key || L.board.name || ''}/${c.id}`) } : (String(p.sig || '').trim() || String(p.name || '').trim()) ? { id: idFor(p.sig, p.name) } : null;
    if (v && v.id) out.push(v.id); } return out; };
LiveLink.prototype.updateLocal = function () { const ids = this.sides.map(L => this.idsOf(L));
  this.sides.forEach((L, i) => { L.ctx = Object.assign({}, L.ctx, { linked: true, recipient: 'local', localIds: [].concat(...this.sides.map((X, j) => j !== i && X.place === L.place ? ids[j] : [])) }); }); };
LiveLink.prototype.step = function (dt) {
  this.updateLocal();
  if (this.t + 1e-9 >= this.nextRound) { this.beacons(); this.nextRound = (Math.floor(this.t / 6 + 1e-9) + 1) * 6; }
  this.exchange(); for (const L of this.sides) L.step(dt); this.t += dt; this.exchange();
};
LiveLink.prototype.fire = function (side, swId) { this.updateLocal(); const L = this.sides[side]; const f = L.fire(swId, this.lib); this.exchange(); return f; };
// Fire one trigger using the live charge; empties the capacitors and cores it drew from.
Live.prototype.fire = function (swId, lib) {
  const tripped = {}; for (const k in this.tripT) { const c = this.board.comps.find(x => x.id === k); if (c && this.t - this.tripT[k] < +cleanParams('breaker', c.params).reset) tripped[k] = true; }
  const ctx = Object.assign({}, this.ctx, { live: { store: this.store, held: this.held, heat: this.heat, counts: this.counts, seq: this.seq, tripped, learned: this.learned, ids: this.ids, copyIds: this.copyIds } });
  for (const id in this.cracked) if (this.cracked[id]) return { results: [{ ok: false, title: 'Cracked', fail: `${COMP[(this.board.comps.find(c => c.id === id) || {}).type || 'cap'].name} is cracked from heat. Reset the live run to repair it.` }], sources: {} };
  const an = analyse(this.board, ctx, lib);
  const f = an.fns.find(x => x.id === swId); if (!f) return null;
  // counters and sequencers move on when this activation reached them; breakers remember when they tripped
  for (const c of this.board.comps) { const st = f.run.status[c.id] || {}, ps = an.passive.status[c.id] || {};
    if (c.type === 'counter' || c.type === 'sequencer') { const map = c.type === 'counter' ? this.counts : this.seq; if (st.reset) map[c.id] = 0; else if (st.counted && !ps.counted) map[c.id] = (map[c.id] || 0) + 1; }
    if (c.type === 'breaker' && st.tripped) this.tripT[c.id] = this.t;
    if (c.type === 'idrune') { if (st.resetId) delete this.ids[c.id]; else if (st.setId) this.ids[c.id] = st.setId; }
    if (c.type === 'database' && st.learn) { const L = this.learned[c.id] = this.learned[c.id] || []; if (!L.some(e => e.id === st.learn.id) && !(cleanParams('database', c.params).entries || []).some(e => e.id === st.learn.id)) L.push({ id: st.learn.id, name: st.learn.name, notes: 'learned this run' }); }
    if ((c.type === 'psensor' || c.type === 'csensor' || c.type === 'ssensor') && st.scanned && !ps.scanned) { this.heat[c.id] = (this.heat[c.id] || 0) + (st.scanHeat || 0); if (this.heat[c.id] >= CRACK_AT) this.cracked[c.id] = this.t; } }
  const before = Object.values(this.store).reduce((a, v) => a + (v || 0), 0);
  const pre = Object.assign({}, this.store);
  { const seenW = {}; for (const r of f.results) if (r.ok) for (const sid of r.src || []) { const so = f.run.sources[sid]; if (so && so.kind === 'wielder' && !seenW[sid]) { seenW[sid] = 1; if (so.spend <= 0.5) this.used.free += so.spend; else this.used.wielder += so.spend; } } }
  const drained = {};
  // charge rules: spend only the charges the function used, taken from the slots they came from
  for (const r of f.results) if (r.ok && r.chargeFrom) for (const sid in r.chargeFrom) { const so = f.run.sources[sid]; if (!so || so.kind !== 'slot' || drained[sid]) continue; drained[sid] = 1; this.store[sid] = Math.max(0, (this.store[sid] || 0) - r.chargeFrom[sid] * so.size * MANA_PER_SP); }
  for (const r of f.results) if (r.ok && r.chargeFrom) for (const sid of r.src || []) { const so = f.run.sources[sid]; if (so && so.kind === 'slot') drained[sid] = 1; }
  for (const r of f.results) for (const sid of r.src || []) {
    const so = f.run.sources[sid]; if (!so) continue;
    if (f.run.metered && f.run.metered[sid] != null && !drained[sid]) { drained[sid] = 1; if (this.store[sid] != null) this.store[sid] = Math.max(0, this.store[sid] - f.run.metered[sid] * MANA_PER_SP); continue; }
    if (so.kind === 'cap' && !drained[sid]) { drained[sid] = 1; this.store[sid] = 0; }
    if (so.kind === 'slot' && !drained[sid] && !r.slotId) { drained[sid] = 1; this.store[sid] = 0; }
    if (so.kind === 'core' && !drained[sid]) { drained[sid] = 1; this.store[sid] = Math.max(0, this.store[sid] - so.pulse * MANA_PER_SP); }
  }
  for (const r of f.results) if (r.latchId) { if (r.set) { this.held[r.latchId] = true; delete this.dropped[r.latchId]; } if (r.release) this.held[r.latchId] = false; }
  for (const r of f.results) if (r.slotId) {
    const c = this.board.comps.find(x => x.id === r.slotId); const capM = this.capacity(c);
    this.store[r.slotId] = (this.store[r.slotId] || 0) + r.add * MANA_PER_SP; this.lastAdd[r.slotId] = this.t;
    const over = this.store[r.slotId] - capM;
    if (over > 1e-6) { this.store[r.slotId] = capM; this.heat[r.slotId] = (this.heat[r.slotId] || 0) + over; if (this.heat[r.slotId] >= CRACK_AT) this.cracked[r.slotId] = this.t; }
  }
  for (const r of f.results) if (r.ok && r.wave) this.outbox.push({ t: this.t, pkt: r.wave, ok: !r.outcome || r.outcome.ok, why: r.outcome && !r.outcome.ok ? r.outcome.msg : null, fn: f.name });
  for (const r of f.results) if (r.ok && r.lookup && this.board.comps.some(c => c.type === 'receiver')) this.pending.push({ due: (Math.floor(this.t / 6 + 1e-9) + 1) * 6, id: r.lookup.id });   // answered by the end of this round
  { const gained = [...new Set(f.results.filter(r => r.slotId && (this.store[r.slotId] || 0) > (pre[r.slotId] || 0) + 1e-6 && (this.board.comps.find(x => x.id === r.slotId) || {}).type === 'ccell').map(r => r.slotId))];
    if (gained.length > 1) { const h = MULTI_HEAT * (gained.length - 1); for (const id of gained) { this.heat[id] = (this.heat[id] || 0) + h; if (this.heat[id] >= CRACK_AT) this.cracked[id] = this.t; }
      this.multiHeat = { t: this.t, n: gained.length, heat: h, ids: gained }; } }
  { const after = Object.values(this.store).reduce((a, v) => a + (v || 0), 0); if (before > after) this.used.cast += (before - after) / MANA_PER_SP; }
  return f;
};
Live.prototype.eta = function (id) {
  const c = this.board.comps.find(x => x.id === id); if (!c) return null;
  const room = this.capacity(c) - (this.store[id] || 0); const r = this.inRate[id] || 0;
  if (room <= 0.01) return 0; if (r <= 1e-9) return Infinity; return room / r;
};

const TRIG_TXT = { kinetic: 'Kinetic (each unarmed hit)', onhit: 'When you hit with an unarmed strike', action: 'Action', bonus: 'Bonus action', reaction: 'Reaction', command: 'Action (command word)', thought: 'No action (a thought)' };

function analyse(board, ctx, lib) {
  lib = Array.isArray(lib) ? lib.filter(b => b && typeof b === 'object') : []; board = flatten(board, lib); ctx = cleanCtx(ctx);
  const passive = run(board, {}, ctx, lib);
  const keyOf = r => r.emitter + '|' + (r.title || '') + '|' + (r.text || '');
  const pkeys = new Set(passive.results.map(keyOf));
  const fns = [];
  if (passive.results.length) fns.push({ id: null, name: 'Passive', trigger: 'Always on', run: passive, results: passive.results });
  const switches = board.comps.filter(c => isTrig(c.type));
  for (const sw of switches) {
    const p = cleanParams(sw.type, sw.params);
    const r = run(board, { [sw.id]: true }, ctx, lib);
    let res = r.results.filter(x => !pkeys.has(keyOf(x)));
    // a Smart Trigger fires only when the whole cost is ready; otherwise it holds and nothing is spent
    if (sw.type === 'smarttrig') { const short = res.find(x => (!x.ok && /\bonly\b|underpowered/i.test(x.fail || '')) || (x.warn || []).some(w => /^Only .* arrived/.test(w)) || x.chargeShort);
      if (short) { r.held = true; res = [{ ok: false, held: true, title: 'Held back', fail: `Smart Trigger held back: ${short.fail || (short.warn || []).find(w => /^Only/.test(w)) || short.chargeShort}. Nothing was spent; it fires once the charge is ready.`, emitter: sw.id, src: [], trace: [] }]; } }
    if (!res.length) {
      const E = Object.entries(r.status), T = cid => (board.comps.find(x => x.id === cid) || {}).type;
      const quiet = n => !n || n === 'Not activated' || n === 'Not held' || /^Listening/.test(n);
      // an Enable Gate that has mana waiting but no signal is what actually blocks the ability: trace its signal back to the gate that went dead
      const GATES = ['xor', 'and', 'or', 'nand', 'nor', 'not'];
      const traceEn = enId => { let best = null; const seen = new Set(); const walk = (cid, d) => { if (!cid || seen.has(cid) || d > 12) return; seen.add(cid); const st = r.status[cid] || {};
          if (GATES.includes(T(cid)) && st.state === 'off' && !quiet(st.note)) best = [cid, st];
          for (const w of board.wires) if (w.to[0] === cid) { const ss = r.status[w.from[0]] || {}; if (ss.state !== 'on' && GATES.includes(T(w.from[0]))) walk(w.from[0], d + 1); } };
        const w0 = board.wires.find(w => w.to[0] === enId && w.to[1] === 'en'); if (w0) walk(w0.from[0], 0); return best; };
      // only Enable Gates whose signal comes (through any parts) from the trigger being pressed
      const fromSw = enId => { const seen = new Set(), st = []; const w0 = board.wires.find(w => w.to[0] === enId && w.to[1] === 'en'); if (w0) st.push(w0.from[0]);
        while (st.length) { const u = st.pop(); if (u === sw.id) return true; if (seen.has(u)) continue; seen.add(u); for (const w of board.wires) if (w.to[0] === u) st.push(w.from[0]); } return false; };
      const blocked = E.filter(([cid, st]) => T(cid) === 'enable' && st.state === 'off' && /^Shut/.test(st.note || '') && fromSw(cid));
      const hops = id0 => { let fr = [id0], d = 0; const seen = new Set(fr); while (fr.length && d < 30) { const nx = []; for (const u of fr) { if (u !== id0 && COMP[T(u)] && COMP[T(u)].emitter) return d; for (const w of board.wires) if (w.from[0] === u && !seen.has(w.to[0])) { seen.add(w.to[0]); nx.push(w.to[0]); } } fr = nx; d++; } return 99; };
      { const ens = E.filter(([cid]) => T(cid) === 'enable' && fromSw(cid)); const mh = Math.min(99, ...ens.map(([cid]) => hops(cid))); for (let i = blocked.length - 1; i >= 0; i--) if (hops(blocked[i][0]) > mh) blocked.splice(i, 1); }
      const why = blocked.map(([cid]) => traceEn(cid)).find(Boolean)
        || E.find(([cid, st]) => st.state === 'fail' && !(passive.status[cid] && passive.status[cid].state === 'fail'))
        || E.find(([cid, st]) => st.state === 'off' && T(cid) === 'ccell' && st.note === 'Empty')
        || E.find(([cid, st]) => st.state === 'off' && !quiet(st.note) && ['xor', 'and', 'or', 'nand', 'nor', 'not'].includes(T(cid)))
        || E.find(([cid, st]) => st.state === 'off' && T(cid) === 'enable' && !quiet(st.note))
        || E.find(([cid, st]) => st.state === 'off' && !quiet(st.note))
        || E.find(([cid, st]) => st.state === 'fail');
      if (why && T(why[0]) && COMP[T(why[0])] && !why[1].note.startsWith(COMP[T(why[0])].name)) why[1] = Object.assign({}, why[1], { note: `${COMP[T(why[0])].name}: ${why[1].note}` });
      const noFingers = board.comps.some(c => c.type === 'finger') && !Object.keys(ctx.fingers || {}).length;
      res.push({ ok: false, title: 'Nothing happens', fail: why ? why[1].note : 'The mana never reaches an emitter (check the wiring after this trigger)', emitter: why ? why[0] : null, hint: noFingers ? 'No Finger Runes are held. Tick the fingers to hold under Situation, then fire again.' : null, src: [], trace: [] });
    }
    fns.push({ id: sw.id, name: p.label || 'Activate', trigger: TRIG_TXT[p.trigger] || p.trigger, run: r, results: res });
  }
  if (board.comps.some(c => c.type === 'receiver')) {
    const r = run(board, {}, Object.assign({}, ctx, { inbound: true }), lib);
    const res = r.results.filter(x => !pkeys.has(keyOf(x)));
    if (!res.length) {
      const ign = Object.entries(r.status).find(([cid, st]) => st.ignored);
      if (ign) res.push({ ok: true, title: 'Ignored', text: 'The wave is addressed to a different signature, so the transponder stays silent.', emitter: ign[0], src: [], trace: [], outcome: { ok: true, msg: 'Not for this holder: ignored.' } });
      else { const why = Object.entries(r.status).find(([cid, st]) => st.state === 'fail'); res.push({ ok: false, title: 'Nothing happens', fail: why ? why[1].note : 'The incoming wave never reaches an emitter', emitter: why ? why[0] : null, src: [], trace: [] }); }
    }
    fns.push({ id: '__in', incoming: true, name: 'Incoming', trigger: 'Automatic, when a wave arrives', run: r, results: res });
  }
  for (const f of fns) for (const res of f.results) {
    res.uses = usesFor(res.src || [], f.run.sources);
    if (res.sustain) res.sustainHold = sustainHold(res.sustain, res.src || [], f.run.sources);
    let per = 0; for (const id of res.src || []) { const s = f.run.sources[id]; if (!s) continue; per += s.kind === 'cap' ? s.size : s.kind === 'core' ? s.pulse : s.kind === 'wielder' ? s.spend : s.kind === 'slot' ? s.size * s.charges : 0; }
    res.perUse = res.slotId ? res.add : per;
  }
  // several Charge Cells filled by one activation share the strain: each takes MULTI_HEAT per extra cell
  const cooledCell = id => board.wires.some(w => w.to[0] === id && w.to[1] === 'cool');
  for (const f of fns) {
    const hit = f.results.filter(r => r.ok && r.slotId && r.outcome && r.outcome.ok !== false && (board.comps.find(c => c.id === r.slotId) || {}).type === 'ccell');
    const ids = [...new Set(hit.map(r => r.slotId))], n = ids.length; if (n < 2) continue;
    const h = MULTI_HEAT * (n - 1); f.multi = { n, heat: h, ids };
    const cool = ids.every(cooledCell), crack = h >= CRACK_AT;
    for (const r of hit) {
      r.warn.push(`This activation fills ${n} Charge Cells at once, so each takes ${h} heat (${MULTI_HEAT} for every cell past the first).` + (crack ? '' : cool ? ' Their coolers have to clear it before the next refill.' : ` Nothing cools them: they crack after ${Math.ceil(CRACK_AT / h)} refills. Wire an Active Cooler to their cool pins.`));
      if (crack) { r.ok = false; r.outcome = { ok: false, msg: `${h} heat in one go is past the ${CRACK_AT} crack point: the cells crack. Fill fewer cells per activation.` }; }
    }
  }
  const multiPassive = (() => { const ids = []; for (const L of passive.log || []) if (L.type === 'ccell' && (L.ins || []).some(i => i.port === 'in' && i.sig && i.sig.kind === 'charge' && i.sig.regen > 0)) ids.push(L.id); return ids; })();
  // warnings that apply to the board as a whole
  const issues = [];
  { const seen = {}; for (const w of board.wires) { const z = board.comps.find(c => c.id === w.to[0]); if (!singlePin(z)) continue; const k = w.to[0] + '|' + w.to[1]; seen[k] = (seen[k] || 0) + 1; }
    for (const k in seen) if (seen[k] > 1) { const [cid, port] = k.split('|'); const z = board.comps.find(c => c.id === cid);
      issues.push({ id: cid, msg: `${COMP[z.type].name}: ${seen[k]} wires go into its ${port} pin, but each pin takes one wire. Join the lines with a Merge${isCoolPin(z, port) ? ', or share one cooler through a Cooling Junction' : ''} first` }); } }
  if (multiPassive.length > 1) issues.push({ id: multiPassive[0], msg: `Charge Cell: ${multiPassive.length} cells fill together from a steady line. Cells that fill within the same 6 s each take ${MULTI_HEAT} heat for every other cell filled with them` + (multiPassive.length - 1 >= CRACK_AT / MULTI_HEAT ? ', which cracks them at once' : '') });
  const allStatus = {};
  for (const f of fns) for (const id in f.run.status) { const s = f.run.status[id]; if (s.state === 'fail' && !allStatus[id]) allStatus[id] = s.note; }
  for (const c of board.comps) {
    const def = COMP[c.type]; if (!def) continue;
    const wired = board.wires.some(w => w.to[0] === c.id) || !pinsOf(c).ins.length;
    const wiredOut = board.wires.some(w => w.from[0] === c.id) || !pinsOf(c).outs.length || c.type === 'module';
    if (c.type === 'module' && !board.wires.some(w => w.to[0] === c.id && w.to[1] === 'in')) { issues.push({ id: c.id, msg: `${def.name}: nothing powers it` }); continue; }
    if (!wired) issues.push({ id: c.id, msg: `${def.name}: nothing feeds it` });
    else if (!wiredOut) issues.push({ id: c.id, msg: `${def.name}: its output goes nowhere` });
  }
  for (const w of (passive.warns || [])) if (w.issue && !issues.some(i => i.id === w.id && i.msg === w.msg)) issues.push({ id: w.id, msg: w.msg });
  { const sw = new Set(signalWires(board)); for (const w of board.wires) if (sw.has(w.id)) { const z = board.comps.find(c => c.id === w.to[0]); if (!z) continue; const ok = LOGIC_PINS[z.type]; if (ok === true || (ok && ok.includes(w.to[1])) || (z.type === 'enable')) continue;
      const m = `${COMP[z.type].name}: a signal wire goes into its ${w.to[1]} pin, but it needs mana. Use an Enable Gate to let the signal switch a power line`; if (!issues.some(i => i.msg === m)) issues.push({ id: z.id, msg: m }); } }
  if (!board.comps.some(c => COMP[c.type] && COMP[c.type].emitter) && !board.comps.some(c => c.type === 'modout' || c.type === 'warmsup' || c.type === 'coolsup' || c.type === 'cryolock')) issues.push({ msg: 'No emitter: the mana has nowhere to come out' });
  if (!board.comps.some(c => COMP[c.type] && (COMP[c.type].cat === 'Power' || c.type === 'modin' || c.type === 'pktsource'))) issues.push({ msg: 'No power source' });
  const gp = board.comps.reduce((a, c) => a + partGp(c, lib), 0);
  const running = { total: passive.costs.reduce((a, x) => a + x.rate, 0), items: passive.costs, modules: passive.modules };
  const wireAtt = Object.assign({}, passive.wireAtt); for (const f of fns) Object.assign(wireAtt, f.run.wireAtt || {});
  // parts inside flattened chips report through their chip on the parent board
  const owner = board.owner || {};
  if (Object.keys(owner).length) {
    const agg = run => { const st = run && run.status; if (!st) return; const by = {};
      for (const [id, s] of Object.entries(st)) { const ch = owner[id]; if (!ch) continue; const a = by[ch] = by[ch] || { state: 'idle', note: '' };
        if (s.state === 'fail') { a.state = 'fail'; a.note = a.note || `${COMP[(board.comps.find(c => c.id === id) || {}).type || 'module'].name}: ${s.note}`; }
        else if (s.state === 'on' && a.state !== 'fail') a.state = 'on'; else if (s.state === 'off' && a.state === 'idle') a.state = 'off'; }
      for (const ch in by) if (!st[ch]) st[ch] = by[ch]; };
    agg(passive); for (const f of fns) agg(f.run);
    for (const i of issues) if (i.id && owner[i.id]) { i.inner = i.id; i.id = owner[i.id]; }
  }
  const sensors = board.comps.filter(c => c.type === 'heatsensor').map(c => ({ id: c.id, at: +cleanParams('heatsensor', c.params).at, owner: owner[c.id] || null }));
  const fingers = board.comps.filter(c => c.type === 'finger').map(c => ({ id: c.id, label: (c.params && c.params.label) || 'Finger', owner: owner[c.id] || null }));
  return { fns, issues, gp, passive, running, wireAtt, fingers, sensors, owner, flat: board };
}

function sheetText(board, an) {
  const L = [`${board.name}`, `Magic implement · ${board.comps.length} components · parts ≈ ${an.gp} gp`, ''];
  if (board.lore) L.push(board.lore, '');
  for (const f of an.fns) {
    for (const r of f.results) {
      if (!r.ok) continue;
      L.push(`***${f.id && !f.incoming ? f.name : r.title}.*** ${f.id ? f.trigger + '. ' : ''}${r.text}${r.spellCost ? ` (${fmt(r.perUse || r.cost)} SP per use; ${r.uses.txt}.)` : ''}`);
    }
  }
  return L.join('\n');
}

registerMaterials(MATERIAL_SEED);
const API = { isMatrix, CANTRIP_PATTERNS, CANTRIP_GP, LiveLink, deviceId, newSerial, cleanPacket, idFromWave, coreSP, coreGp, registerMaterials, cleanMaterial, MATERIALS, MATERIAL_SEED, MAT_STATES, MAT_CATS, SIZES, senseDesc, registerSpells, spellCatalog, recordOf, spellWording, BUILTIN, cleanSpell, customSpells, SPELLS, DUR_OPTS, DTYPES, SAVES, flatten, withPorts, portsOfBoard, isPorted, signalWires, pinsOf, isCoolPin, STATS, STAT_NAME, MULTI_HEAT, singlePin, PHIAL_GP, PHIAL_DRAW, QMULT, QNAME, ATTUNE, HEAT_SHARE, heatShare, partGp, gpFor, MANA_PER_SP, CRYSTALS, Live, dur, CRACK_AT, DISSIPATE, COST, ORD, SPELLS, SPELL_ORDER, COMP, CATS, CAT_COLOR, ITEMS, RECIPIENTS, TARGETS, INTYPES, INTO, TRIG_TXT,
  defParams, defaultCtx, cleanBoard, cleanParams, cleanCtx, run, analyse, sheetText, idFor, fmt, tierCosts };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.IW = API;
})(typeof window !== 'undefined' ? window : globalThis);
