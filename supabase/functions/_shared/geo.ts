// Malaysian geo dictionary for the extractor. Names match supabase/seed/my_districts.csv exactly.
// Towns map to their district so "Bangsar" or "Subang" resolves to a filterable district + state.

export const STATES: Record<string, string[]> = {
  "Johor": ["johor", "jb"],
  "Kedah": ["kedah"],
  "Kelantan": ["kelantan"],
  "Melaka": ["melaka", "malacca"],
  "Negeri Sembilan": ["negeri sembilan", "n9", "n. sembilan", "nsembilan"],
  "Pahang": ["pahang"],
  "Penang": ["penang", "pulau pinang", "p. pinang"],
  "Perak": ["perak"],
  "Perlis": ["perlis"],
  "Selangor": ["selangor", "sgor"],
  "Terengganu": ["terengganu", "trg"],
  "Sabah": ["sabah"],
  "Sarawak": ["sarawak"],
  "Kuala Lumpur": ["kuala lumpur", "kl", "wp kuala lumpur"],
  "Putrajaya": ["putrajaya"],
  "Labuan": ["labuan"],
};

// town/area alias → [district, state]
export const TOWNS: Record<string, [string, string]> = {
  // Kuala Lumpur
  "bangsar": ["Kuala Lumpur", "Kuala Lumpur"], "cheras": ["Kuala Lumpur", "Kuala Lumpur"],
  "kepong": ["Kuala Lumpur", "Kuala Lumpur"], "setapak": ["Kuala Lumpur", "Kuala Lumpur"],
  "wangsa maju": ["Kuala Lumpur", "Kuala Lumpur"], "mont kiara": ["Kuala Lumpur", "Kuala Lumpur"],
  "sri petaling": ["Kuala Lumpur", "Kuala Lumpur"], "bukit jalil": ["Kuala Lumpur", "Kuala Lumpur"],
  "old klang road": ["Kuala Lumpur", "Kuala Lumpur"], "okr": ["Kuala Lumpur", "Kuala Lumpur"],
  "desa park": ["Kuala Lumpur", "Kuala Lumpur"], "segambut": ["Kuala Lumpur", "Kuala Lumpur"],
  "titiwangsa": ["Kuala Lumpur", "Kuala Lumpur"], "brickfields": ["Kuala Lumpur", "Kuala Lumpur"],
  "taman tun": ["Kuala Lumpur", "Kuala Lumpur"], "ttdi": ["Kuala Lumpur", "Kuala Lumpur"],
  "sentul": ["Kuala Lumpur", "Kuala Lumpur"], "kuchai lama": ["Kuala Lumpur", "Kuala Lumpur"],
  "sri hartamas": ["Kuala Lumpur", "Kuala Lumpur"], "pudu": ["Kuala Lumpur", "Kuala Lumpur"],
  "bukit bintang": ["Kuala Lumpur", "Kuala Lumpur"], "klcc": ["Kuala Lumpur", "Kuala Lumpur"],
  "jalan ipoh": ["Kuala Lumpur", "Kuala Lumpur"], "setiawangsa": ["Kuala Lumpur", "Kuala Lumpur"],
  // Selangor – Petaling
  "petaling jaya": ["Petaling", "Selangor"], "pj": ["Petaling", "Selangor"], "subang jaya": ["Petaling", "Selangor"],
  "subang": ["Petaling", "Selangor"], "usj": ["Petaling", "Selangor"], "puchong": ["Petaling", "Selangor"],
  "shah alam": ["Petaling", "Selangor"], "damansara": ["Petaling", "Selangor"], "kota damansara": ["Petaling", "Selangor"],
  "ara damansara": ["Petaling", "Selangor"], "kelana jaya": ["Petaling", "Selangor"], "sunway": ["Petaling", "Selangor"],
  "bandar sunway": ["Petaling", "Selangor"], "setia alam": ["Petaling", "Selangor"],
  "glenmarie": ["Petaling", "Selangor"], "sungai buloh": ["Petaling", "Selangor"], "bandar utama": ["Petaling", "Selangor"],
  "mutiara damansara": ["Petaling", "Selangor"], "ss2": ["Petaling", "Selangor"], "tropicana": ["Petaling", "Selangor"],
  // Selangor – others
  "kajang": ["Hulu Langat", "Selangor"], "putra perdana": ["Sepang", "Selangor"], "bandar seri putra": ["Hulu Langat", "Selangor"], "tun hussein onn": ["Hulu Langat", "Selangor"], "tun hussien onn": ["Hulu Langat", "Selangor"], "btho": ["Hulu Langat", "Selangor"], "eco majestic": ["Hulu Langat", "Selangor"],
  "seri kembangan": ["Petaling", "Selangor"], "sri kembangan": ["Petaling", "Selangor"], "serdang": ["Petaling", "Selangor"],
  "kota warisan": ["Sepang", "Selangor"], "cybersouth": ["Sepang", "Selangor"], "antara gapi": ["Hulu Selangor", "Selangor"], "raub": ["Raub", "Pahang"], "senawang": ["Seremban", "Negeri Sembilan"], "bangi": ["Hulu Langat", "Selangor"], "semenyih": ["Hulu Langat", "Selangor"],
  "ampang": ["Hulu Langat", "Selangor"], "balakong": ["Hulu Langat", "Selangor"], "cheras selangor": ["Hulu Langat", "Selangor"],
  "batu caves": ["Gombak", "Selangor"], "selayang": ["Gombak", "Selangor"], "rawang": ["Gombak", "Selangor"],
  "gombak": ["Gombak", "Selangor"], "kuang": ["Gombak", "Selangor"],
  "klang": ["Klang", "Selangor"], "port klang": ["Klang", "Selangor"], "bukit tinggi": ["Klang", "Selangor"],
  "kapar": ["Klang", "Selangor"], "meru": ["Klang", "Selangor"], "bandar botanic": ["Klang", "Selangor"],
  "cyberjaya": ["Sepang", "Selangor"], "dengkil": ["Sepang", "Selangor"], "salak tinggi": ["Sepang", "Selangor"],
  "banting": ["Kuala Langat", "Selangor"], "jenjarom": ["Kuala Langat", "Selangor"],
  "kuala selangor": ["Kuala Selangor", "Selangor"], "puncak alam": ["Kuala Selangor", "Selangor"],
  "kuala kubu bharu": ["Hulu Selangor", "Selangor"], "kkb": ["Hulu Selangor", "Selangor"],
  "bukit beruntung": ["Hulu Selangor", "Selangor"], "sabak bernam": ["Sabak Bernam", "Selangor"],
  "sekinchan": ["Sabak Bernam", "Selangor"],
  // Johor
  "johor bahru": ["Johor Bahru", "Johor"], "skudai": ["Johor Bahru", "Johor"], "iskandar puteri": ["Johor Bahru", "Johor"],
  "nusajaya": ["Johor Bahru", "Johor"], "pasir gudang": ["Johor Bahru", "Johor"], "masai": ["Johor Bahru", "Johor"],
  "mount austin": ["Johor Bahru", "Johor"], "tebrau": ["Johor Bahru", "Johor"], "kulai": ["Kulai", "Johor"],
  "batu pahat": ["Batu Pahat", "Johor"], "muar": ["Muar", "Johor"], "kluang": ["Kluang", "Johor"],
  "segamat": ["Segamat", "Johor"], "pontian": ["Pontian", "Johor"], "kota tinggi": ["Kota Tinggi", "Johor"],
  // Penang
  "georgetown": ["Timur Laut", "Penang"], "george town": ["Timur Laut", "Penang"], "jelutong": ["Timur Laut", "Penang"],
  "air itam": ["Timur Laut", "Penang"], "tanjung tokong": ["Timur Laut", "Penang"],
  "bayan lepas": ["Barat Daya", "Penang"], "balik pulau": ["Barat Daya", "Penang"], "bayan baru": ["Barat Daya", "Penang"],
  "butterworth": ["Seberang Perai Utara", "Penang"], "bukit mertajam": ["Seberang Perai Tengah", "Penang"],
"nibong tebal": ["Seberang Perai Selatan", "Penang"],
  "simpang ampat": ["Seberang Perai Selatan", "Penang"],
  // Perak
  "ipoh": ["Kinta", "Perak"], "taiping": ["Larut Matang dan Selama", "Perak"], "teluk intan": ["Hilir Perak", "Perak"],
  "sitiawan": ["Manjung", "Perak"], "lumut": ["Manjung", "Perak"], "kampar": ["Kampar", "Perak"],
  "tanjung malim": ["Muallim", "Perak"], "batu gajah": ["Kinta", "Perak"],
  // Others
  "seremban": ["Seremban", "Negeri Sembilan"], "nilai": ["Seremban", "Negeri Sembilan"],
  "port dickson": ["Port Dickson", "Negeri Sembilan"], "kuantan": ["Kuantan", "Pahang"], "temerloh": ["Temerloh", "Pahang"],
  "bentong": ["Bentong", "Pahang"], "alor setar": ["Kota Setar", "Kedah"], "alor star": ["Kota Setar", "Kedah"],
  "sungai petani": ["Kuala Muda", "Kedah"], "kulim": ["Kulim", "Kedah"], "langkawi": ["Langkawi", "Kedah"],
  "kangar": ["Perlis", "Perlis"], "kota bharu": ["Kota Bharu", "Kelantan"], "kuala terengganu": ["Kuala Terengganu", "Terengganu"],
  "kemaman": ["Kemaman", "Terengganu"], "ayer keroh": ["Melaka Tengah", "Melaka"], "melaka city": ["Melaka Tengah", "Melaka"],
  "kota kinabalu": ["Kota Kinabalu", "Sabah"], "kk": ["Kota Kinabalu", "Sabah"], "sandakan": ["Sandakan", "Sabah"],
  "tawau": ["Tawau", "Sabah"], "penampang": ["Penampang", "Sabah"], "kuching": ["Kuching", "Sarawak"],
  "miri": ["Miri", "Sarawak"], "sibu": ["Sibu", "Sarawak"], "bintulu": ["Bintulu", "Sarawak"],
  "putrajaya": ["Putrajaya", "Putrajaya"], "labuan": ["Labuan", "Labuan"],
};

export interface Place { state?: string; district?: string; area?: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (s: string) => new RegExp(`(^|[^a-z0-9])${esc(s)}([^a-z0-9]|$)`, "i");

/** Longest-alias-first match so "subang jaya" wins over "subang", "kuala selangor" over "selangor". */
const DISTRICTS = [...new Map(Object.values(TOWNS).map(([d, s]) => [d, [d, s] as const])).values()]
  .filter(([d, s]) => d !== s).sort((a, b) => b[0].length - a[0].length);

const POSTCODES: [number, number, string][] = [
  [1000, 2800, "Perlis"], [5000, 9810, "Kedah"], [10000, 14400, "Penang"], [15000, 18500, "Kelantan"], [20000, 24300, "Terengganu"],
  [25000, 28800, "Pahang"], [30000, 36810, "Perak"], [39000, 39200, "Pahang"], [40000, 48300, "Selangor"], [49000, 49000, "Pahang"],
  [50000, 60000, "Kuala Lumpur"], [62000, 62988, "Putrajaya"], [63000, 68100, "Selangor"], [69000, 69000, "Pahang"],
  [70000, 73509, "Negeri Sembilan"], [75000, 78309, "Melaka"], [79000, 86900, "Johor"], [87000, 87033, "Labuan"],
  [88000, 91309, "Sabah"], [93000, 98859, "Sarawak"],
];
export function postcodeState(text: string): string | undefined {
  for (const m of text.matchAll(/(?<![\d.\/-])(\d{5})(?![\d.\/-])/g)) {
    const n = +m[1];
    const hit = POSTCODES.find(([a, b]) => n >= a && n <= b);
    if (hit) return hit[2];
  }
  return undefined;
}

export function findPlace(text: string): Place {
  const pc = postcodeState(text);
  const p = findPlaceByName(text);
  // precedence: a written state ("WP Kuala Lumpur") > postcode (68100 spans KL + Selangor) > town guess ("Jalan Sibu" ≠ Sarawak)
  const t = text.toLowerCase();
  const said = STATE_NAMES.filter((s) => STATES[s].some((al) => al.length > 3 && wordRe(al).test(t)));
  const want = pc && said.includes(pc) ? pc : p.state && said.includes(p.state) ? p.state : said[0] ?? pc;
  if (!want || want === p.state) return p;
  return ["Kuala Lumpur", "Putrajaya", "Labuan"].includes(want) ? { state: want, district: want } : { state: want };
}

function findPlaceByName(text: string): Place {
  const t = text.toLowerCase();
  const towns = Object.keys(TOWNS).sort((a, b) => b.length - a.length);
  for (const town of towns) {
    if (wordRe(town).test(t)) {
      const [district, state] = TOWNS[town];
      const area = town.length <= 3 ? town.toUpperCase() : town.replace(/\b\w/g, (c) => c.toUpperCase());
      return { state, district, area };
    }
  }
  // district names themselves ("Hulu Langat", "Petaling")
  for (const [district, state] of DISTRICTS) if (wordRe(district.toLowerCase()).test(t)) return { state, district, area: district };
  const aliases = Object.entries(STATES).flatMap(([s, al]) => al.map((a) => [a, s] as const))
    .sort((a, b) => b[0].length - a[0].length);
  for (const [alias, state] of aliases) {
    if (alias.length <= 3 && !new RegExp(`(^|[^a-z0-9])${esc(alias)}([^a-z0-9]|$)`).test(t)) continue;
    if (wordRe(alias).test(t)) {
      if (["Kuala Lumpur", "Putrajaya", "Labuan", "Perlis"].includes(state)) return { state, district: state };
      return { state };
    }
  }
  return {};
}

export const STATE_NAMES = Object.keys(STATES);
export const hashtag = (s: string) => "#" + s.toLowerCase().replace(/[^a-z0-9]+/g, "");
