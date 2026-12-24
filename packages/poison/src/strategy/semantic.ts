import { createHash } from 'crypto';

const SWAP_TABLES: Record<string, string[][]> = {
  colors: [
    ['red', 'crimson', 'scarlet', 'maroon', 'burgundy'],
    ['blue', 'navy', 'cobalt', 'azure', 'teal'],
    ['green', 'emerald', 'olive', 'lime', 'sage'],
    ['yellow', 'gold', 'amber', 'lemon', 'canary'],
    ['purple', 'violet', 'lavender', 'plum', 'mauve'],
    ['orange', 'tangerine', 'peach', 'apricot', 'coral'],
    ['pink', 'rose', 'salmon', 'fuchsia', 'magenta'],
    ['brown', 'tan', 'chocolate', 'chestnut', 'sienna'],
    ['gray', 'silver', 'charcoal', 'slate', 'ash'],
    ['white', 'ivory', 'cream', 'pearl', 'snow'],
    ['black', 'onyx', 'ebony', 'jet', 'obsidian'],
  ],
  sizes: [
    ['small', 'medium', 'large'],
    ['xs', 's', 'm', 'l', 'xl'],
    ['tiny', 'compact', 'standard', 'oversized'],
    ['narrow', 'regular', 'wide'],
    ['short', 'average', 'tall'],
    ['thin', 'thick', 'dense'],
    ['lightweight', 'midweight', 'heavyweight'],
  ],
  materials: [
    ['cotton', 'polyester', 'nylon', 'silk', 'linen'],
    ['leather', 'faux leather', 'suede', 'canvas'],
    ['steel', 'aluminum', 'titanium', 'iron'],
    ['oak', 'walnut', 'maple', 'cherry', 'birch'],
    ['wool', 'cashmere', 'fleece', 'velvet'],
    ['glass', 'crystal', 'acrylic', 'ceramic'],
    ['rubber', 'silicone', 'latex', 'vinyl'],
    ['marble', 'granite', 'quartz', 'sandstone'],
    ['copper', 'brass', 'bronze', 'pewter'],
    ['bamboo', 'rattan', 'wicker', 'cork'],
  ],
  locations: [
    ['north', 'south', 'east', 'west'],
    ['left', 'right', 'center'],
    ['top', 'bottom', 'middle'],
    ['front', 'back', 'side'],
    ['inner', 'outer', 'central'],
    ['upper', 'lower', 'mid'],
    ['nearby', 'distant', 'remote'],
    ['indoor', 'outdoor', 'covered'],
    ['urban', 'suburban', 'rural'],
    ['coastal', 'inland', 'mountainous'],
  ],
  time: [
    ['morning', 'afternoon', 'evening', 'night'],
    ['daily', 'weekly', 'monthly', 'yearly'],
    ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
    ['saturday', 'sunday'],
    ['spring', 'summer', 'autumn', 'winter'],
    ['dawn', 'dusk', 'twilight', 'daybreak'],
    ['early', 'late', 'prompt', 'delayed'],
    ['brief', 'prolonged', 'extended', 'momentary'],
    ['ancient', 'medieval', 'modern', 'contemporary'],
    ['hourly', 'biweekly', 'quarterly', 'annually'],
  ],
  quantity: [
    ['single', 'double', 'triple'],
    ['pair', 'set', 'bundle', 'pack'],
    ['few', 'several', 'many', 'numerous'],
    ['some', 'plenty', 'ample', 'abundant'],
    ['minimal', 'moderate', 'substantial', 'extensive'],
    ['scarce', 'limited', 'sufficient', 'surplus'],
  ],
  food: [
    ['chicken', 'beef', 'pork', 'lamb', 'turkey'],
    ['salmon', 'tuna', 'cod', 'trout', 'shrimp'],
    ['rice', 'pasta', 'bread', 'noodles', 'couscous'],
    ['apple', 'banana', 'orange', 'grape', 'mango'],
    ['tomato', 'potato', 'onion', 'carrot', 'pepper'],
    ['basil', 'oregano', 'thyme', 'rosemary', 'cilantro'],
    ['cheddar', 'mozzarella', 'parmesan', 'brie', 'gouda'],
    ['espresso', 'latte', 'cappuccino', 'americano', 'mocha'],
    ['cake', 'pie', 'brownie', 'cookie', 'muffin'],
    ['soup', 'stew', 'broth', 'chowder', 'bisque'],
    ['grilled', 'baked', 'fried', 'steamed', 'roasted'],
    ['salty', 'sweet', 'sour', 'bitter', 'savory'],
  ],
  technology: [
    ['laptop', 'desktop', 'tablet', 'workstation'],
    ['bluetooth', 'wifi', 'ethernet', 'cellular'],
    ['ssd', 'hdd', 'nvme', 'emmc'],
    ['android', 'ios', 'windows', 'linux', 'macos'],
    ['chrome', 'firefox', 'safari', 'edge'],
    ['python', 'javascript', 'java', 'typescript', 'ruby'],
    ['server', 'client', 'gateway', 'proxy'],
    ['encryption', 'hashing', 'signing', 'encoding'],
    ['cpu', 'gpu', 'tpu', 'npu'],
    ['gigabyte', 'terabyte', 'megabyte', 'petabyte'],
    ['upload', 'download', 'sync', 'stream'],
    ['router', 'switch', 'hub', 'modem', 'firewall'],
  ],
  geography: [
    ['ocean', 'sea', 'lake', 'river', 'pond'],
    ['mountain', 'hill', 'valley', 'plateau', 'ridge'],
    ['desert', 'forest', 'jungle', 'prairie', 'tundra'],
    ['island', 'peninsula', 'archipelago', 'atoll'],
    ['continent', 'subcontinent', 'region', 'territory'],
    ['tropical', 'temperate', 'arctic', 'arid', 'humid'],
    ['volcano', 'glacier', 'canyon', 'cliff', 'cave'],
    ['bay', 'gulf', 'strait', 'channel', 'fjord'],
    ['northern', 'southern', 'eastern', 'western'],
    ['hemisphere', 'equator', 'tropics', 'poles'],
  ],
  professions: [
    ['doctor', 'surgeon', 'physician', 'specialist'],
    ['lawyer', 'attorney', 'solicitor', 'barrister'],
    ['teacher', 'professor', 'instructor', 'tutor'],
    ['engineer', 'architect', 'designer', 'developer'],
    ['chef', 'cook', 'baker', 'caterer'],
    ['nurse', 'paramedic', 'therapist', 'pharmacist'],
    ['pilot', 'captain', 'navigator', 'aviator'],
    ['journalist', 'reporter', 'correspondent', 'editor'],
    ['accountant', 'auditor', 'analyst', 'consultant'],
    ['carpenter', 'plumber', 'electrician', 'mechanic'],
    ['manager', 'director', 'supervisor', 'coordinator'],
    ['scientist', 'researcher', 'scholar', 'investigator'],
  ],
};

const WORD_LOOKUP = new Map<string, { table: string[]; index: number }>();
for (const entries of Object.values(SWAP_TABLES)) {
  for (const table of entries) {
    for (let i = 0; i < table.length; i++) {
      WORD_LOOKUP.set(table[i]!.toLowerCase(), { table, index: i });
    }
  }
}

const HTML_TAG_PATTERN = /<[^>]*>/g;
const URL_PATTERN = /https?:\/\/[^\s<>"]+/g;
const EMAIL_PATTERN = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const CODE_BLOCK_PATTERN = /`[^`]*`|```[\s\S]*?```/g;

function buildProtectedRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const patterns = [HTML_TAG_PATTERN, URL_PATTERN, EMAIL_PATTERN, CODE_BLOCK_PATTERN];

  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      ranges.push([m.index, m.index + m[0].length]);
    }
  }

  return ranges.sort((a, b) => a[0] - b[0]);
}

function isInProtectedRange(offset: number, ranges: Array<[number, number]>): boolean {
  for (const [start, end] of ranges) {
    if (offset >= start && offset < end) return true;
    if (start > offset) break;
  }
  return false;
}

export function poisonSemantics(text: string, seed: string): string {
  const protectedRanges = buildProtectedRanges(text);
  let matchIndex = 0;

  return text.replace(/\b[\w\s]+?\b/g, (match, offset: number) => {
    if (isInProtectedRange(offset, protectedRanges)) return match;

    const lower = match.toLowerCase().trim();
    const entry = WORD_LOOKUP.get(lower);
    if (!entry) return match;

    const hash = createHash('sha256').update(`${seed}:sem:${matchIndex}`).digest();
    matchIndex++;

    let newIndex = hash[0]! % entry.table.length;
    if (newIndex === entry.index) {
      newIndex = (newIndex + 1) % entry.table.length;
    }

    let replacement = entry.table[newIndex]!;

    if (match[0] === match[0]!.toUpperCase()) {
      replacement = replacement[0]!.toUpperCase() + replacement.slice(1);
    }
    if (match === match.toUpperCase()) {
      replacement = replacement.toUpperCase();
    }

    return replacement;
  });
}
