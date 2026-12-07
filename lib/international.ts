/**
 * Is a signup outside India? Used by Sales & Outreach → International.
 * International when the phone's country code isn't India's (+91…), or the profile location
 * names a country or well-known city outside India (e.g. "Lagos, Nigeria", "Seattle, WA, USA").
 * Small Indian towns, typos and free text don't match the foreign list, so they stay India.
 */

const COUNTRIES = [
  "usa", "u\\.s\\.a\\.?", "united states", "america", "canada", "mexico", "brazil", "argentina", "chile", "colombia", "peru",
  "uk", "u\\.k\\.", "united kingdom", "england", "scotland", "wales", "ireland", "france", "germany", "deutschland",
  "netherlands", "holland", "belgium", "switzerland", "austria", "italy", "italia", "spain", "portugal", "sweden",
  "norway", "denmark", "finland", "poland", "czech", "hungary", "romania", "greece", "turkey", "türkiye", "ukraine",
  "russia", "georgia", "armenia", "israel", "uae", "u\\.a\\.e\\.?", "united arab emirates", "dubai", "abu dhabi",
  "sharjah", "saudi", "ksa", "qatar", "doha", "kuwait", "bahrain", "oman", "muscat", "jordan", "lebanon", "egypt",
  "morocco", "tunisia", "algeria", "nigeria", "ghana", "kenya", "uganda", "tanzania", "rwanda", "ethiopia",
  "south africa", "zambia", "zimbabwe", "cameroon", "senegal", "ivory coast", "côte d'ivoire", "botswana", "malawi",
  "mozambique", "namibia", "pakistan", "bangladesh", "sri lanka", "nepal", "bhutan", "maldives", "afghanistan",
  "china", "hong kong", "taiwan", "japan", "korea", "singapore", "malaysia", "indonesia", "thailand", "vietnam",
  "philippines", "cambodia", "myanmar", "australia", "new zealand", "fiji", "mauritius", "iran", "iraq",
]
const CITIES = [
  "new york", "nyc", "san francisco", "bay area", "san jose", "seattle", "boston", "chicago", "austin", "dallas",
  "houston", "denver", "atlanta", "los angeles", "san diego", "washington,? dc", "miami", "philadelphia", "phoenix",
  "toronto", "vancouver", "montreal", "london", "manchester", "dublin", "paris", "berlin", "munich", "amsterdam",
  "zurich", "stockholm", "madrid", "barcelona", "lisbon", "milan", "rome", "warsaw", "prague", "vienna", "tbilisi",
  "lagos", "abuja", "nairobi", "accra", "johannesburg", "cape town", "kampala", "dar es salaam", "kigali", "cairo",
  "karachi", "lahore", "islamabad", "dhaka", "colombo", "kathmandu", "riyadh", "jeddah", "tokyo", "seoul", "beijing",
  "shanghai", "shenzhen", "bangkok", "jakarta", "kuala lumpur", "manila", "ho chi minh", "hanoi", "sydney",
  "melbourne", "brisbane", "auckland",
]
const FOREIGN = new RegExp(`(^|[^a-z])(${[...COUNTRIES, ...CITIES].join("|")})([^a-z]|$)`, "i")
// US / Canada addresses written as "City, TX" or "City, CA, US".
const US_STATE = /,\s*(al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tx|ut|vt|va|wa|wv|wi|wy|on|bc|us)\s*(,|$)/i

export type Region = { international: boolean; reason: string | null }

/** `countryCode` is the phone's code ("+1", "91"…); `assumed` when the dashboard guessed +91. */
export function regionOf(countryCode: string | null | undefined, assumed: boolean, location: string | null | undefined): Region {
  const cc = (countryCode || "").replace(/\D/g, "")
  if (cc && !assumed && !cc.startsWith("91")) return { international: true, reason: `Phone +${cc}` }
  const loc = (location || "").trim()
  // "Tamil Nadu"-style text is not foreign; only a named foreign place counts.
  if (loc && (FOREIGN.test(loc) || US_STATE.test(loc)) && !/\bindia\b/i.test(loc)) return { international: true, reason: loc }
  return { international: false, reason: null }
}
