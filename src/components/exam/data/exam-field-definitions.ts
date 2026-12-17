import { PD_EYE_MIN, PD_EYE_MAX, PD_COMB_MIN, PD_COMB_MAX } from "./exam-constants";
import { PRESCRIPTION_CYL_RANGE, PRESCRIPTION_POWER_RANGE } from "@/utils/optometry-utils";

export interface FieldConfig {
  label: string;
  step?: string;
  type?: string;
  min?: number;
  max?: number;
  showPlus?: boolean;
  suffix?: string;
  unit?: string;
  center?: boolean;
  lookupType?: string;
  options?: string[];
  textOptions?: string[];
  textValueAliases?: Record<string, string>;
  displayAliases?: Record<string, string>;
}

export const EXAM_FIELDS = {
  SPH: {
    label: "SPH",
    step: "0.25",
    type: "number",
    min: PRESCRIPTION_POWER_RANGE.min,
    max: PRESCRIPTION_POWER_RANGE.max,
    showPlus: true,
    textOptions: [
      "Plano",
      "Balance",
      "Amblyopia",
      "Occluder",
      "Frosted / Matte",
    ],
    textValueAliases: { Plano: "0" },
    displayAliases: {
      Ambliyopya: "Amblyopia",
      Amblyopya: "Amblyopia",
      Ambliyopia: "Amblyopia",
      Ambli: "Amblyopia",
      Balanc: "Balance",
      Occlud: "Occluder",
      Oclude: "Occluder",
      Matt: "Frosted / Matte",
      Matte: "Frosted / Matte",
      Frosted: "Frosted / Matte",
      "Frosted Matte": "Frosted / Matte",
      "Frosted/Matte": "Frosted / Matte",
    },
  } as FieldConfig,
  CYL: {
    label: "CYL",
    step: "0.25",
    type: "number",
    min: PRESCRIPTION_CYL_RANGE.min,
    max: PRESCRIPTION_CYL_RANGE.max,
    showPlus: true,
  } as FieldConfig,
  AXIS: {
    label: "AXIS",
    step: "1",
    type: "number",
    min: 0,
    max: 180,
    showPlus: false,
  } as FieldConfig,
  ADD: {
    label: "ADD",
    step: "0.25",
    type: "number",
    min: 0,
    max: 5,
    showPlus: true,
  } as FieldConfig,
  PRISM: {
    label: "PRISM",
    step: "0.25",
    type: "number",
    min: 0,
    max: 50,
    showPlus: false,
  } as FieldConfig,
  NPC_DISTANCE: {
    label: "NPC",
    step: "0.5",
    type: "number",
    min: 0,
    max: 99,
    suffix: "cm",
    showPlus: false,
  } as FieldConfig,
  NPC_RESULT: {
    label: "Result",
    type: "select",
    options: ["OS Out", "OD Out", "OU Out", "None"],
  } as FieldConfig,
  COVER_TEST_PRISM: {
    label: "Prism",
    step: "0.5",
    type: "number",
    min: 0,
    max: 99,
    suffix: "Δ",
    showPlus: false,
  } as FieldConfig,
  COVER_TEST_HORIZONTAL_DEVIATION: {
    label: "Deviation",
    type: "select",
    options: ["Esotropia", "Exotropia", "Ortho", "Esophoria", "Exophoria"],
  } as FieldConfig,
  COVER_TEST_VERTICAL_DEVIATION: {
    label: "Deviation",
    type: "select",
    options: ["Hypertropia", "Hypotropia", "Hyperphoria", "Hypophoria", "Iso"],
  } as FieldConfig,
  MADDOX_HORIZONTAL_DIRECTION: {
    label: "Direction",
    type: "select",
    options: ["EXO", "ESO"],
  } as FieldConfig,
  MADDOX_VERTICAL_DIRECTION: {
    label: "Direction",
    type: "select",
    options: ["R/L", "L/R"],
  } as FieldConfig,
  MADDOX_WING_PRISM: {
    label: "Prism",
    step: "0.25",
    type: "number",
    min: 0,
    max: 50,
    suffix: "Δ",
    showPlus: false,
  } as FieldConfig,
  MADDOX_WING_HYPER_EYE: {
    label: "Eye",
    type: "select",
    options: ["R", "L"],
  } as FieldConfig,
  PD_FAR: {
    label: "PD FAR",
    step: "0.5",
    type: "number",
    min: PD_EYE_MIN,
    max: 45,
    showPlus: false,
    suffix: "mm",
  } as FieldConfig,
  PD_NEAR: {
    label: "PD NEAR",
    step: "0.5",
    type: "number",
    min: PD_EYE_MIN,
    max: 45,
    showPlus: false,
    suffix: "mm",
  } as FieldConfig,
  PD_COMB: {
    label: "PD",
    step: "0.5",
    type: "number",
    min: PD_COMB_MIN,
    max: PD_COMB_MAX,
    showPlus: false,
    suffix: "mm",
  } as FieldConfig,
  PUPIL_DIAMETER: {
    label: "קוטר אישון",
    step: "0.5",
    type: "number",
    min: 0,
    max: 12,
    unit: "mm",
  } as FieldConfig,
  CORNEAL_DIAMETER: {
    label: "קוטר קרנית",
    step: "0.1",
    type: "number",
    min: 9,
    max: 24,
    unit: "mm",
  } as FieldConfig,
  EYELID_APERTURE: {
    label: "מפתח עפעף",
    step: "0.1",
    type: "number",
    min: 0,
    max: 30,
    unit: "mm",
  } as FieldConfig,
  BUT: {
    label: "BUT",
    step: "0.1",
    type: "number",
    min: 0,
    unit: "sec",
  } as FieldConfig,
  FCC: {
    label: "FCC",
    step: "0.25",
    type: "number",
    min: -7,
    max: 5,
    showPlus: true,
  } as FieldConfig,
  BASE: {
    label: "BASE",
    step: "0.1",
    type: "number",
    showPlus: false,
    center: true,
  } as FieldConfig,
  BC: {
    label: "BC",
    step: "0.01",
    type: "number",
    min: 7.5,
    max: 12,
    showPlus: false,
  } as FieldConfig,
  CONTACT_LENS_BC: {
    label: "BC",
    step: "0.01",
    type: "number",
    min: 7.5,
    max: 10.0,
    suffix: "mm",
    showPlus: false,
    textOptions: ["Flat", "Steep"],
    displayAliases: { flat: "Flat", flt: "Flat", steep: "Steep", stp: "Steep" },
  } as FieldConfig,
  OZ: {
    label: "OZ",
    step: "0.1",
    type: "number",
    min: 0,
    max: 12,
    showPlus: false,
  } as FieldConfig,
  CONTACT_LENS_OZ: {
    label: "OZ",
    step: "0.1",
    type: "number",
    min: 5.0,
    max: 12.0,
    suffix: "mm",
    showPlus: false,
  } as FieldConfig,
  DIAM: {
    label: "DIAM",
    step: "0.1",
    type: "number",
    min: 5.0,
    max: 20,
    suffix: "mm",
    showPlus: false,
  } as FieldConfig,
  CONTACT_LENS_DIAM: {
    label: "DIAM",
    step: "0.1",
    type: "number",
    min: 5.0,
    max: 18.0,
    suffix: "mm",
    showPlus: false,
  } as FieldConfig,
  READ: {
    label: "READ",
    step: "0.25",
    type: "number",
    min: 0,
    max: 5,
    showPlus: true,
  } as FieldConfig,
  INT: {
    label: "INT",
    step: "0.25",
    type: "number",
    min: 0,
    max: 5,
    showPlus: true,
  } as FieldConfig,
  BIF: {
    label: "BIF",
    step: "0.25",
    type: "number",
    min: 0,
    max: 5,
    showPlus: true,
  } as FieldConfig,
  MUL: {
    label: "MUL",
    step: "0.25",
    type: "number",
    min: 0,
    max: 5,
    showPlus: true,
  } as FieldConfig,
  IOP: {
    label: "IOP",
    step: "0.1",
    type: "number",
    min: 0,
    max: 60,
    showPlus: false,
  } as FieldConfig,
  SE: {
    label: "SE",
    step: "0.25",
    type: "number",
    showPlus: true,
  } as FieldConfig,
  VA: {
    label: "VA",
    step: "0.1",
    type: "number",
    showPlus: false,
  } as FieldConfig,
  FV: {
    label: "FV",
    type: "va",
  } as FieldConfig,
  IV: {
    label: "IV",
    type: "nvj",
  } as FieldConfig,
  NV_J: {
    label: "NV/J",
    type: "nvj",
  } as FieldConfig,
  J: {
    label: "J",
    step: "1",
    type: "number",
    showPlus: false,
    center: true,
  } as FieldConfig,
  HIGH: {
    label: "HIGH",
    step: "0.5",
    type: "number",
    showPlus: false,
  } as FieldConfig,
  MM: {
    label: "MM",
    min: 0,
    step: "0.1",
    type: "number",
    showPlus: false,
  } as FieldConfig,
  READ_AD: {
    label: "ADD",
    step: "0.25",
    type: "number",
    min: 0,
    max: 5,
    showPlus: true,
  } as FieldConfig,
  CONTACT_LENS_TYPE: {
    label: "סוג",
    type: "text",
    lookupType: "contactLensType",
  } as FieldConfig,
  CONTACT_LENS_MODEL: {
    label: "דגם",
    type: "text",
    lookupType: "contactLensModel",
  } as FieldConfig,
  CONTACT_LENS_SUPPLIER: {
    label: "ספק",
    type: "text",
    lookupType: "contactLensSupplier",
  } as FieldConfig,
  CONTACT_LENS_MATERIAL: {
    label: "חומר",
    type: "text",
    lookupType: "contactEyeMaterial",
  } as FieldConfig,
  CONTACT_LENS_COLOR: {
    label: "צבע",
    type: "text",
    lookupType: "contactLensColor",
  } as FieldConfig,
  CONTACT_LENS_QUANTITY: {
    label: "כמות",
    type: "number",
    step: "1",
    min: 0,
  } as FieldConfig,
  CONTACT_LENS_ORDER_QUANTITY: {
    label: "להזמין",
    type: "number",
    step: "1",
    min: 0,
  } as FieldConfig,
  CONTACT_LENS_DX: {
    label: "DX",
    type: "number",
    step: "1",
    min: 83,
    max: 180,
    showPlus: false,
  } as FieldConfig,
  FL_TIME: {
    label: "Fl. Time",
    type: "number",
    step: "1",
    min: 0,
    max: 30,
    suffix: 'sec',
  } as FieldConfig,
  BIO_M: {
    label: "Bio. M.",
    type: "select",
    options: [
      "Grade 0 (Clear)",
      "Grade 1 (Trace)",
      "Grade 2 (Mild)",
      "Grade 3 (Moderate)",
      "Grade 4 (Severe)",
      "Staining",
      "Neovascularization",
      "GPC / Papillae",
      "Edema",
      "Infiltrates",
    ],
  } as FieldConfig,
  STEREO_FLY: {
    label: "Fly",
    type: "select",
    options: ["pass", "fail"],
  } as FieldConfig,
  STEREO_CIRCLE: {
    label: "Circle",
    type: "number",
    min: 0,
    max: 10,
    step: "1",
  } as FieldConfig,
};

/**
 * Shared logic for PD field configurations with dynamic restrictions.
 */
export class PDFieldConfigProvider {
  /**
   * Returns the config for PD Near field, restricted to be at least the value of PD Far.
   */
  static getNearConfig(farValue: string | number | undefined): FieldConfig {
    const numFar = typeof farValue === 'string' ? parseFloat(farValue) : farValue;
    const baseConfig = EXAM_FIELDS.PD_NEAR;
    
    if (numFar !== undefined && !isNaN(numFar)) {
      return {
        ...baseConfig,
        max: numFar
      };
    }
    
    return baseConfig;
  }
}

export const formatValueWithSign = (value: string | number | undefined): string => {
  if (value === undefined || value === "" || value === null) return "";
  const num = typeof value === "string" ? parseFloat(value) : value;
  if (isNaN(num)) return value.toString();
  if (num > 0) return `+${num.toFixed(2)}`;
  if (num === 0) return "0.00";
  return num.toFixed(2); // Negative already has -
};

export const cleanValueForSign = (value: string): string => {
  // Utility to strip + when parsing back to number if needed, 
  // though parseFloat handles it.
  return value.replace("+", "");
};
