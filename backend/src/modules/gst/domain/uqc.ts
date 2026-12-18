/**
 * Unit Quantity Codes (UQC) of the GST system, used in the HSN summary of
 * GSTR-1 and on e-invoices. Items carry a free-text unit; it is mapped to a
 * UQC here. Services are reported with "NA" and no quantity. A unit that is
 * not recognised is reported as OTH (others) and flagged for review.
 */
export const UQC_CODES: Readonly<Record<string, string>> = {
  BAG: 'Bags', BAL: 'Bale', BDL: 'Bundles', BKL: 'Buckles', BOU: 'Billion of units', BOX: 'Box', BTL: 'Bottles', BUN: 'Bunches',
  CAN: 'Cans', CBM: 'Cubic meters', CCM: 'Cubic centimeters', CMS: 'Centimeters', CTN: 'Cartons', DOZ: 'Dozens', DRM: 'Drums',
  GGK: 'Great gross', GMS: 'Grammes', GRS: 'Gross', GYD: 'Gross yards', KGS: 'Kilograms', KLR: 'Kilolitre', KME: 'Kilometre',
  LTR: 'Litres', MLT: 'Millilitre', MTR: 'Meters', MTS: 'Metric ton', NOS: 'Numbers', OTH: 'Others', PAC: 'Packs', PCS: 'Pieces',
  PRS: 'Pairs', QTL: 'Quintal', ROL: 'Rolls', SET: 'Sets', SQF: 'Square feet', SQM: 'Square meters', SQY: 'Square yards',
  TBS: 'Tablets', TGM: 'Ten gross', THD: 'Thousands', TON: 'Tonnes', TUB: 'Tubes', UGS: 'US gallons', UNT: 'Units', YDS: 'Yards',
};

const SYNONYMS: Readonly<Record<string, string>> = {
  kg: 'KGS', kgs: 'KGS', kilo: 'KGS', kilos: 'KGS', kilogram: 'KGS', kilograms: 'KGS',
  g: 'GMS', gm: 'GMS', gms: 'GMS', gram: 'GMS', grams: 'GMS', gramme: 'GMS', grammes: 'GMS',
  l: 'LTR', lt: 'LTR', ltr: 'LTR', ltrs: 'LTR', litre: 'LTR', litres: 'LTR', liter: 'LTR', liters: 'LTR',
  ml: 'MLT', millilitre: 'MLT', milliliter: 'MLT', kl: 'KLR', kilolitre: 'KLR',
  m: 'MTR', mtr: 'MTR', mtrs: 'MTR', meter: 'MTR', meters: 'MTR', metre: 'MTR', metres: 'MTR',
  cm: 'CMS', cms: 'CMS', centimeter: 'CMS', centimetre: 'CMS', km: 'KME', kms: 'KME', kilometer: 'KME', kilometre: 'KME',
  pc: 'PCS', pcs: 'PCS', piece: 'PCS', pieces: 'PCS',
  no: 'NOS', nos: 'NOS', 'no.': 'NOS', 'nos.': 'NOS', number: 'NOS', numbers: 'NOS', each: 'NOS', ea: 'NOS',
  unit: 'UNT', units: 'UNT', u: 'UNT',
  box: 'BOX', boxes: 'BOX', doz: 'DOZ', dozen: 'DOZ', dozens: 'DOZ', set: 'SET', sets: 'SET',
  pack: 'PAC', packs: 'PAC', pkt: 'PAC', pkts: 'PAC', packet: 'PAC', packets: 'PAC', bag: 'BAG', bags: 'BAG',
  bottle: 'BTL', bottles: 'BTL', btl: 'BTL', carton: 'CTN', cartons: 'CTN', ctn: 'CTN',
  sqm: 'SQM', 'sq m': 'SQM', 'sq.m': 'SQM', 'sq mtr': 'SQM', sqft: 'SQF', 'sq ft': 'SQF', 'sq.ft': 'SQF', sqyd: 'SQY', 'sq yd': 'SQY',
  ton: 'TON', tons: 'TON', tonne: 'TON', tonnes: 'TON', mt: 'MTS', 'metric ton': 'MTS', quintal: 'QTL', qtl: 'QTL',
  pair: 'PRS', pairs: 'PRS', roll: 'ROL', rolls: 'ROL', bundle: 'BDL', bundles: 'BDL', drum: 'DRM', drums: 'DRM',
  can: 'CAN', cans: 'CAN', tube: 'TUB', tubes: 'TUB', tablet: 'TBS', tablets: 'TBS', tab: 'TBS',
  yard: 'YDS', yards: 'YDS', yd: 'YDS', cbm: 'CBM', 'cubic meter': 'CBM', 'cubic metre': 'CBM', ccm: 'CCM', bale: 'BAL', bales: 'BAL',
  thousand: 'THD', thousands: 'THD', gross: 'GRS',
};

/** True for SAC codes (chapter 99 is services). */
export const isServiceCode = (hsnSac: string | null): boolean => hsnSac !== null && hsnSac.startsWith('99');

/**
 * UQC for a line: "NA" for services, the matching code for a known unit, or
 * OTH with `recognised: false` when the unit is missing or unknown.
 */
export function uqcOf(unit: string | null, isService: boolean): { uqc: string; recognised: boolean } {
  if (isService) return { uqc: 'NA', recognised: true };
  if (!unit || !unit.trim()) return { uqc: 'OTH', recognised: false };
  const raw = unit.trim();
  const upper = raw.toUpperCase();
  if (upper in UQC_CODES) return { uqc: upper, recognised: upper !== 'OTH' };
  const mapped = SYNONYMS[raw.toLowerCase().replace(/\s+/g, ' ')];
  return mapped ? { uqc: mapped, recognised: true } : { uqc: 'OTH', recognised: false };
}
