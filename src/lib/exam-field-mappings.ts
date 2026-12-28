import { OPTICPLUS_CARD_TYPES, type OpticPlusCardType } from './opticplus-cards'
import { IMPORTED_COPY_FLAG } from './imported-exam-seed'
import { PrismAxisCompatibility } from './prism-axis-compatibility'
import {
  SOFTOPTIC_COVER_TEST_FIELDS,
  SOFTOPTIC_MADDOX_GRID_FIELDS,
} from '@/components/exam/data/softoptic-phoria-fields'
import {
  OpticalExam,
  OldRefExam,
  OldRefractionExam,
  OldRefractionExtensionExam,
  ObjectiveExam,
  SubjectiveExam,
  FinalSubjectiveExam,
  FinalPrescriptionExam,
  CompactPrescriptionExam,
  AdditionExam,
  RetinoscopExam,
  RetinoscopDilationExam,
  UncorrectedVAExam,
  KeratometerExam,
  KeratometerFullExam,
  CornealTopographyExam,
  CoverTestExam,
  CoverTestV2Exam,
  SoftOpticCoverTestExam,
  SoftOpticMaddoxGridExam,
  SchirmerTestExam,
  ContactLensDiameters,
  ContactLensDetails,
  KeratometerContactLens,
  ContactLensExam,
  ContactLensOrder,
  MaddoxRodExam,
  StereoTestExam,
  RGExam,
  RGBalanceExam,
  MaddoxWingExam,
  OcularMotorAssessmentExam,
  NPCExam
} from './db/schema-interface'

/** Bookkeeping that says where a card is drawn, not what was measured. */
export const CARD_BOOKKEEPING: ReadonlySet<string> = new Set(['layout_instance_id', 'source_layout_instance_id', 'card_instance_id', 'card_id', 'tab_index', 'title', 'id', '__source', IMPORTED_COPY_FLAG])

// The type of an old-refraction tab is kept with the tab, and a new tab already has one.
const TAB_TYPE_FIELDS = new Set(['r_glasses_type', 'l_glasses_type'])

const isMeasurementField = (field: string) => !CARD_BOOKKEEPING.has(field) && !TAB_TYPE_FIELDS.has(field) && !field.startsWith('_')

/** Whether a tab holds anything besides its place and its type. */
export const hasTabContent = (data: Record<string, unknown>) =>
  Object.entries(data).some(([field, value]) => isMeasurementField(field) && value != null && String(value).trim() !== '')

export type ExamComponentType =
  | OpticPlusCardType
  | 'optitech-examination'
  | 'optitech-prescription'
  | 'optitech-contact-measurements'
  | 'optitech-accommodation'
  | 'optitech-binocular'
  | 'optitech-glasses-check'
  | 'optitech-contact-check'
  | 'optitech-vision-check'
  | 'old-ref'
  | 'old-refraction'
  | 'old-refraction-extension'
  | 'objective'
  | 'subjective'
  | 'addition'
  | 'final-subjective'
  | 'final-prescription'
  | 'compact-prescription'
  | 'retinoscop'
  | 'retinoscop-dilation'
  | 'uncorrected-va'
  | 'keratometer'
  | 'keratometer-full'
  | 'corneal-topography'
  | 'cover-test'
  | 'cover-test-v2'
  | 'softoptic-cover-test'
  | 'softoptic-maddox-grid'
  | 'softoptic-ocular-mot'
  | 'softoptic-rg'
  | 'softoptic-details'
  | 'schirmer-test'
  | 'anamnesis'
  | 'notes'
  | 'contact-lens-diameters'
  | 'contact-lens-details'
  | 'keratometer-contact-lens'
  | 'contact-lens-exam'
  | 'contact-lens-order'
  | 'over-refraction'
  | 'old-contact-lenses'
  | 'new-contact-lenses'
  | 'sensation-vision-stability'
  | 'diopter-adjustment-panel'
  | 'fusion-range'
  | 'maddox-rod'
  | 'maddox-wing'
  | 'stereo-test'
  | 'rg'
  | 'rg-balance'
  | 'ocular-motor-assessment'
  | 'npc';

export const fullExamsList: ExamComponentType[] = [
  ...OPTICPLUS_CARD_TYPES,
  'optitech-examination',
  'optitech-prescription',
  'optitech-contact-measurements',
  'optitech-accommodation',
  'optitech-binocular',

  'old-ref',
  'old-refraction',
  'old-refraction-extension',
  'objective',
  'subjective',
  'addition',
  'final-subjective',
  'final-prescription',
  'compact-prescription',
  'retinoscop',
  'retinoscop-dilation',
  'uncorrected-va',
  'keratometer',
  'keratometer-full',
  'corneal-topography',
  'cover-test',
  'cover-test-v2',
  'softoptic-cover-test',
  'softoptic-maddox-grid',
  'softoptic-ocular-mot',
  'softoptic-rg',
  'softoptic-details',
  'schirmer-test',
  'anamnesis',
  'notes',
  'contact-lens-diameters',
  'contact-lens-details',
  'keratometer-contact-lens',
  'contact-lens-exam',
  'contact-lens-order',
  'over-refraction',
  'old-contact-lenses',
  'new-contact-lenses',
  'sensation-vision-stability',
  'diopter-adjustment-panel',
  'fusion-range',
  'maddox-rod',
  'maddox-wing',
  'stereo-test',
  'rg',
  'rg-balance',
  'ocular-motor-assessment',
  'npc',
];

export const examComponentTypeToExamFields: Record<ExamComponentType, ExamComponentType[]> = {
  'opticplus-prescription-details': [],
  'opticplus-contact-fitting': [],
  'opticplus-measurements': [],
  'opticplus-ocular-health': [],
  'opticplus-binocular': [],
  'opticplus-questionnaire': [],
  'opticplus-legacy-history': [],
  'old-ref': [],
  'old-refraction': [],
  'old-refraction-extension': [],
  'objective': [],
  'subjective': [],
  'addition': [],
  'final-subjective': [],
  'final-prescription': [],
  'compact-prescription': [],
  'retinoscop': [],
  'retinoscop-dilation': [],
  'uncorrected-va': [],
  'keratometer': [],
  'keratometer-full': [],
  'corneal-topography': [],
  'cover-test': [],
  'cover-test-v2': [],
  'optitech-examination': [],
  'optitech-prescription': [],
  'optitech-contact-measurements': [],
  'optitech-accommodation': [],
  'optitech-binocular': [],
  'optitech-glasses-check': [],
  'optitech-contact-check': [],
  'optitech-vision-check': [],
  'softoptic-cover-test': [],
  'softoptic-maddox-grid': [],
  'softoptic-ocular-mot': [],
  'softoptic-rg': [],
  'softoptic-details': [],
  'schirmer-test': [],
  'anamnesis': [],
  'notes': [],
  'contact-lens-diameters': [],
  'contact-lens-details': [],
  'keratometer-contact-lens': [],
  'contact-lens-exam': [],
  'contact-lens-order': [],
  'over-refraction': [],
  'old-contact-lenses': [],
  'new-contact-lenses': [],
  'sensation-vision-stability': [],
  'diopter-adjustment-panel': [],
  'fusion-range': [],
  'maddox-rod': [],
  'maddox-wing': [],
  'stereo-test': [],
  'rg': [],
  'rg-balance': [],
  'ocular-motor-assessment': [],
  'npc': [],
};

export type ExamDataType = OpticalExam | OldRefExam | OldRefractionExam | OldRefractionExtensionExam | ObjectiveExam | SubjectiveExam | FinalSubjectiveExam | FinalPrescriptionExam | CompactPrescriptionExam | AdditionExam | RetinoscopExam | RetinoscopDilationExam | UncorrectedVAExam | KeratometerExam | KeratometerFullExam | CornealTopographyExam | CoverTestExam | CoverTestV2Exam | SoftOpticCoverTestExam | SoftOpticMaddoxGridExam | SchirmerTestExam | ContactLensDiameters | ContactLensDetails | KeratometerContactLens | ContactLensExam | ContactLensOrder | StereoTestExam | RGExam | RGBalanceExam | MaddoxRodExam | MaddoxWingExam | NPCExam

export interface FieldMapping {
  [sourceField: string]: string | null
}

export interface ComponentFieldMappings {
  [targetComponentType: string]: FieldMapping
}

export class ExamFieldMapper {
  private static defaultMaps: Record<ExamComponentType, ExamComponentType[]> = {
  'opticplus-prescription-details': [],
  'opticplus-contact-fitting': [],
  'opticplus-measurements': [],
  'opticplus-ocular-health': [],
  'opticplus-binocular': [],
  'opticplus-questionnaire': [],
  'opticplus-legacy-history': [],
    'old-ref': [],
    'old-refraction': fullExamsList,
    'old-refraction-extension': fullExamsList,
    'objective': fullExamsList,
    'subjective': fullExamsList,
    'final-subjective': fullExamsList,
    'final-prescription': fullExamsList,
    'compact-prescription': fullExamsList,
    'addition': fullExamsList,
    'retinoscop': fullExamsList,
    'retinoscop-dilation': fullExamsList,
    'uncorrected-va': [],
    'keratometer': fullExamsList,
    'keratometer-full': fullExamsList,
    'corneal-topography': fullExamsList,
    'cover-test': ['cover-test', 'uncorrected-va'],
    'cover-test-v2': ['cover-test-v2'],
    'optitech-examination': [],
    'optitech-prescription': [],
    'optitech-contact-measurements': [],
    'optitech-accommodation': [],
    'optitech-binocular': [],
    'optitech-glasses-check': [],
    'optitech-contact-check': [],
    'optitech-vision-check': [],
    'softoptic-cover-test': ['softoptic-cover-test'],
    'softoptic-maddox-grid': ['softoptic-maddox-grid'],
    'softoptic-ocular-mot': ['softoptic-ocular-mot'],
    'softoptic-rg': ['softoptic-rg'],
    'softoptic-details': ['softoptic-details'],
    'schirmer-test': [],
    'anamnesis': [],
    'notes': [],
    'contact-lens-diameters': fullExamsList,
    'contact-lens-details': fullExamsList,
    'keratometer-contact-lens': fullExamsList,
    'contact-lens-exam': fullExamsList,
    'contact-lens-order': [],
    'over-refraction': fullExamsList,
    'old-contact-lenses': fullExamsList,
    'new-contact-lenses': fullExamsList,
    'sensation-vision-stability': fullExamsList,
    'diopter-adjustment-panel': fullExamsList,
    'fusion-range': fullExamsList,
    'maddox-rod': ['maddox-rod'],
    'maddox-wing': ['maddox-wing'],
    'stereo-test': ['stereo-test'],
    'rg': ['rg'],
    'rg-balance': ['rg-balance'],
    'ocular-motor-assessment': ['ocular-motor-assessment'],
    'npc': ['npc'],
  }

  private static explicitMappings: Partial<Record<ExamComponentType, ComponentFieldMappings>> = {
    'keratometer': {
      'objective': {
        r_k1: 'r_sph',
        r_k2: 'r_cyl',
        r_axis: 'r_ax',
        l_k1: 'l_sph',
        l_k2: 'l_cyl',
        l_axis: 'l_ax'
      },
      'subjective': {
        r_k1: 'r_sph',
        r_k2: 'r_cyl',
        r_axis: 'r_ax',
        l_k1: 'l_sph',
        l_k2: 'l_cyl',
        l_axis: 'l_ax'
      }
    }
  }

  private static getFieldNames(componentType: ExamComponentType): string[] {
    switch (componentType) {
      case 'old-ref':
        return ['role', 'source', 'contacts']
      case 'old-refraction':
        return ['r_sph', 'r_cyl', 'r_ax', 'r_pris', 'r_base', 'r_va', 'r_ad', 'l_sph', 'l_cyl', 'l_ax', 'l_pris', 'l_base', 'l_va', 'l_ad', 'comb_va', 'r_j', 'l_j', 'comb_j']
      case 'old-refraction-extension':
        return ['r_sph', 'r_cyl', 'r_ax', 'r_pr_h', 'r_base_h', 'r_pr_v', 'r_base_v', 'r_va', 'r_ad', 'r_j', 'r_pd_far', 'r_pd_close', 'l_sph', 'l_cyl', 'l_ax', 'l_pr_h', 'l_base_h', 'l_pr_v', 'l_base_v', 'l_va', 'l_ad', 'l_j', 'l_pd_far', 'l_pd_close', 'comb_va', 'comb_j', 'comb_pd_far', 'comb_pd_close', 'r_glasses_type', 'l_glasses_type']
      case 'objective':
        return ['r_sph', 'r_cyl', 'r_ax', 'r_se', 'l_sph', 'l_cyl', 'l_ax', 'l_se']
      case 'subjective':
        return ['r_fa', 'r_fa_tuning', 'r_sph', 'r_cyl', 'r_ax', 'r_pris', 'r_base', 'r_pr_h', 'r_base_h', 'r_pr_v', 'r_base_v', 'r_va', 'r_pd_close', 'r_pd_far', 'l_fa', 'l_fa_tuning', 'l_sph', 'l_cyl', 'l_ax', 'l_pris', 'l_base', 'l_pr_h', 'l_base_h', 'l_pr_v', 'l_base_v', 'l_va', 'l_pd_close', 'l_pd_far', 'comb_fa', 'comb_fa_tuning', 'comb_va', 'comb_pd_close', 'comb_pd_far']
      case 'final-subjective':
        return ['r_sph', 'r_cyl', 'r_ax', 'r_pris', 'r_base', 'r_pr_h', 'r_base_h', 'r_pr_v', 'r_base_v', 'r_va', 'r_j', 'r_pd_close', 'r_pd_far', 'l_sph', 'l_cyl', 'l_ax', 'l_pris', 'l_base', 'l_pr_h', 'l_base_h', 'l_pr_v', 'l_base_v', 'l_va', 'l_j', 'l_pd_close', 'l_pd_far', 'comb_va', 'comb_j', 'comb_pd_close', 'comb_pd_far']
      case 'final-prescription':
        return ['r_sph', 'r_cyl', 'r_ax', 'r_pris', 'r_base', 'r_va', 'r_j', 'r_ad', 'r_pd_far', 'r_pd_close', 'r_high', 'r_diam', 'l_sph', 'l_cyl', 'l_ax', 'l_pris', 'l_base', 'l_va', 'l_j', 'l_ad', 'l_pd_far', 'l_pd_close', 'l_high', 'l_diam', 'comb_va', 'comb_j', 'comb_pd_far', 'comb_pd_close', 'comb_high']
      case 'compact-prescription':
        return ['r_sph', 'r_cyl', 'r_ax', 'r_pris', 'r_base', 'r_va', 'r_ad', 'r_pd', 'l_sph', 'l_cyl', 'l_ax', 'l_pris', 'l_base', 'l_va', 'l_ad', 'l_pd', 'comb_va', 'comb_pd']
      case 'addition':
        return ['r_fcc', 'r_read', 'r_int', 'r_bif', 'r_mul', 'r_j', 'r_iop', 'l_fcc', 'l_read', 'l_int', 'l_bif', 'l_mul', 'l_j', 'l_iop', 'comb_j']
      case 'retinoscop':
        return ['r_sph', 'r_cyl', 'r_ax', 'r_reflex', 'r_pd_far', 'r_pd_close', 'l_sph', 'l_cyl', 'l_ax', 'l_reflex', 'l_pd_far', 'l_pd_close', 'comb_pd_far', 'comb_pd_close', 'method']
      case 'retinoscop-dilation':
        return ['r_sph', 'r_cyl', 'r_ax', 'r_reflex', 'r_pd_far', 'r_pd_close', 'l_sph', 'l_cyl', 'l_ax', 'l_reflex', 'l_pd_far', 'l_pd_close', 'comb_pd_far', 'comb_pd_close', 'method']
      case 'uncorrected-va':
        return ['r_fv', 'r_iv', 'r_nv_j', 'l_fv', 'l_iv', 'l_nv_j']
      case 'keratometer':
        return ['r_k1', 'r_k2', 'r_axis', 'l_k1', 'l_k2', 'l_axis']
      case 'keratometer-full':
        return [
          'r_dpt_k1', 'r_dpt_k2', 'l_dpt_k1', 'l_dpt_k2',
          'r_mm_k1', 'r_mm_k2', 'l_mm_k1', 'l_mm_k2',
          'r_mer_k1', 'r_mer_k2', 'l_mer_k1', 'l_mer_k2',
          'r_astig', 'l_astig'
        ]
      case 'corneal-topography':
        return ['l_note', 'r_note', 'title']
      case 'cover-test':
        return ['deviation_type', 'deviation_direction', 'fv_1', 'fv_2', 'nv_1', 'nv_2']
      case 'cover-test-v2':
        return [
          'cc_far_horizontal_prism', 'cc_far_horizontal_deviation',
          'cc_near_horizontal_prism', 'cc_near_horizontal_deviation',
          'cc_far_vertical_prism', 'cc_far_vertical_deviation',
          'cc_near_vertical_prism', 'cc_near_vertical_deviation',
          'sc_far_horizontal_prism', 'sc_far_horizontal_deviation',
          'sc_near_horizontal_prism', 'sc_near_horizontal_deviation',
          'sc_far_vertical_prism', 'sc_far_vertical_deviation',
          'sc_near_vertical_prism', 'sc_near_vertical_deviation',
        ]
      case 'softoptic-cover-test':
        return [...SOFTOPTIC_COVER_TEST_FIELDS]
      case 'softoptic-maddox-grid':
        return [...SOFTOPTIC_MADDOX_GRID_FIELDS]
      case 'softoptic-ocular-mot':
        return ['ocular_motility', 'acc_r', 'acc_l', 'cnp_cm', 'cnp_eye']
      case 'softoptic-rg':
        return ['rg_status', 'suppressed_eye', 'pr_h', 'base_h', 'pr_v', 'base_v']
      case 'softoptic-details':
        return []
      case 'schirmer-test':
        return ['r_mm', 'l_mm', 'r_but', 'l_but']
      case 'notes':
        return ['title', 'note']
      case 'contact-lens-diameters':
        return ['pupil_diameter', 'corneal_diameter', 'eyelid_aperture']
      case 'contact-lens-details':
        return ['r_type', 'r_model', 'r_supplier', 'r_material', 'r_color', 'r_quantity', 'r_order_quantity', 'r_dx', 'l_type', 'l_model', 'l_supplier', 'l_material', 'l_color', 'l_quantity', 'l_order_quantity', 'l_dx']
      case 'keratometer-contact-lens':
        return ['r_rh', 'r_rv', 'r_avg', 'r_cyl', 'r_ax', 'r_ecc', 'l_rh', 'l_rv', 'l_avg', 'l_cyl', 'l_ax', 'l_ecc']
      case 'contact-lens-exam':
        return ['r_type', 'r_model', 'r_bc', 'r_oz', 'r_diam', 'r_sph', 'r_cyl', 'r_ax', 'r_read_ad', 'r_dd', 'r_va', 'r_j', 'l_type', 'l_model', 'l_bc', 'l_oz', 'l_diam', 'l_sph', 'l_cyl', 'l_ax', 'l_read_ad', 'l_dd', 'l_va', 'l_j', 'comb_va', 'comb_j']
      case 'contact-lens-order':
        return ['contact_lens_id', 'clinic_id', 'supply_in_clinic_id', 'order_status', 'advisor', 'deliverer', 'delivery_date', 'priority', 'guaranteed_date', 'approval_date', 'cleaning_solution', 'disinfection_solution', 'rinsing_solution']
      case 'over-refraction':
        return [
          'r_sph', 'r_cyl', 'r_ax', 'r_va', 'r_j', 'r_add', 'r_florescent', 'r_bio_m',
          'l_sph', 'l_cyl', 'l_ax', 'l_va', 'l_j', 'l_add', 'l_florescent', 'l_bio_m',
          'comb_va', 'comb_j',
        ];
      case 'old-contact-lenses':
      case 'new-contact-lenses':
        return [
          'r_lens_type', 'r_model', 'r_supplier', 'r_bc', 'r_diam', 'r_sph', 'r_cyl', 'r_ax', 'r_va', 'r_j',
          'l_lens_type', 'l_model', 'l_supplier', 'l_bc', 'l_diam', 'l_sph', 'l_cyl', 'l_ax', 'l_va', 'l_j',
          'comb_va', 'comb_j',
        ];
      case 'sensation-vision-stability':
        return [
          'r_sensation', 'l_sensation',
          'r_vision', 'l_vision',
          'r_stability', 'l_stability',
          'r_movement', 'l_movement',
          'r_recommendations', 'l_recommendations'
        ];
      case 'fusion-range':
        return [
          'fv_base_in', 'fv_base_in_recovery', 'fv_base_out', 'fv_base_out_recovery',
          'nv_base_in', 'nv_base_in_recovery', 'nv_base_out', 'nv_base_out_recovery'
        ];
      case 'maddox-rod':
        return [
          'schema_version', 'with_horizontal_prism', 'with_horizontal_direction',
          'with_vertical_prism', 'with_vertical_direction', 'without_horizontal_prism',
          'without_horizontal_direction', 'without_vertical_prism', 'without_vertical_direction'
        ];
      case 'maddox-wing':
        return ['exo_phoria', 'eso_phoria', 'hyper_phoria', 'hyper_eye', 'near_vision'];
      case 'stereo-test':
        return [
          'fly_result', 'circle_score', 'circle_max', 'circle_9_score', 'circle_3_score'
        ];
      case 'rg':
        return [
          'rg_status', 'suppressed_eye'
        ];
      case 'rg-balance':
        return ['r_green', 'r_equal', 'r_red', 'l_green', 'l_equal', 'l_red'];
      case 'ocular-motor-assessment':
        return [
          'ocular_motility', 'acc_od', 'acc_os', 'npc_break', 'npc_recovery'
        ];
      case 'npc':
        return ['ocular_motility', 'eye_out_at_break', 'npc_break', 'npc_recovery'];
      default:
        return []
    }
  }

  private static generateDefaultMapping(sourceType: ExamComponentType, targetType: ExamComponentType): FieldMapping {
    const sourceFields = this.getFieldNames(sourceType)
    const targetFields = this.getFieldNames(targetType)
    const mapping: FieldMapping = {}

    sourceFields.forEach(sourceField => {
      if (targetFields.includes(sourceField)) {
        mapping[sourceField] = sourceField
      } else {
        mapping[sourceField] = null
      }
    })

    // Compact cards store distance PD as *_pd; full cards use *_pd_far.
    // The old and new contact lenses cards store the lens type as *_lens_type; the other lens cards use *_type.
    for (const eye of ['r', 'l', 'comb']) {
      for (const [one, other] of [['pd', 'pd_far'], ['lens_type', 'type']].map(pair => pair.map(field => `${eye}_${field}`))) {
        if (sourceFields.includes(one) && targetFields.includes(other)) mapping[one] = other;
        if (sourceFields.includes(other) && targetFields.includes(one)) mapping[other] = one;
      }
    }
    return mapping
  }

  static getFieldMapping(sourceType: ExamComponentType, targetType: ExamComponentType): FieldMapping {
    const explicitMapping = this.explicitMappings[sourceType]?.[targetType]
    if (explicitMapping) {
      return explicitMapping
    }

    const defaultMapList = this.defaultMaps[sourceType] || []
    if (sourceType === targetType || defaultMapList.includes(targetType)) {
      return this.generateDefaultMapping(sourceType, targetType)
    }

    return {}
  }

  static copyData(
    sourceData: Record<string, unknown>,
    targetData: Record<string, unknown>,
    sourceType: ExamComponentType,
    targetType: ExamComponentType
  ): Record<string, unknown> {
    const mapping = { ...this.getFieldMapping(sourceType, targetType) }
    if (sourceType === targetType) {
      for (const field of [...this.plainFields(targetData), ...this.plainFields(sourceData)]) mapping[field] ??= field
    }
    const result: Record<string, unknown> = { ...targetData }

    Object.entries(mapping).forEach(([sourceField, targetField]) => {
      if (targetField) {
        const sourceValue = (sourceData as any)[sourceField] ?? ''
        ;(result as any)[targetField] = sourceValue
      }
    })

    // The horizontal prism is stored under two names; a source with only one of them sets both.
    const written = new Set(Object.values(mapping))
    for (const field of written) {
      const linked = field && PrismAxisCompatibility.linkedField(targetType, field)
      if (linked && !written.has(linked)) result[linked] = result[field]
    }

    return result
  }

  /** The fields a copy changes in the target card, as its change handler takes them. Everything else in the card stays as stored. */
  static copyChanges(...args: Parameters<typeof ExamFieldMapper.copyData>): Array<[string, string]> {
    const targetData = args[1]
    return Object.entries(this.copyData(...args))
      .filter(([field, value]) => (field === 'title' || !CARD_BOOKKEEPING.has(field)) && value !== undefined && value !== targetData[field])
      .map(([field, value]) => [field, (typeof value === 'boolean' ? value : String(value ?? '')) as string])
  }

  /** Measurements a card holds beyond the listed fields, such as a second unit or an imported detail. */
  private static plainFields(data: Record<string, unknown>): string[] {
    return Object.keys(data || {}).filter(field => isMeasurementField(field) && typeof data[field] !== 'object')
  }

  static clearData(data: Record<string, unknown>, componentType: ExamComponentType): Record<string, unknown> {
    const clearedData: Record<string, unknown> = {}

    new Set([...this.getFieldNames(componentType), ...this.plainFields(data)]).forEach(key => {
      clearedData[key as keyof Record<string, unknown>] = '' as unknown as string
    })

    return clearedData
  }

  static updateMapping(
    sourceType: ExamComponentType,
    targetType: ExamComponentType,
    newMapping: FieldMapping
  ): void {
    if (!this.explicitMappings[sourceType]) {
      this.explicitMappings[sourceType] = {}
    }
    this.explicitMappings[sourceType]![targetType] = newMapping
  }

  static addToDefaultMap(sourceType: ExamComponentType, targetType: ExamComponentType): void {
    if (!this.defaultMaps[sourceType]) {
      this.defaultMaps[sourceType] = []
    }
    if (!this.defaultMaps[sourceType].includes(targetType)) {
      this.defaultMaps[sourceType].push(targetType)
    }
  }

  static removeFromDefaultMap(sourceType: ExamComponentType, targetType: ExamComponentType): void {
    if (this.defaultMaps[sourceType]) {
      this.defaultMaps[sourceType] = this.defaultMaps[sourceType].filter(type => type !== targetType)
    }
  }

  static isInDefaultMap(sourceType: ExamComponentType, targetType: ExamComponentType): boolean {
    return this.defaultMaps[sourceType]?.includes(targetType) || false
  }

  static isComponentAvailable(componentType: ExamComponentType, availableComponents: ExamComponentType[]): boolean {
    return availableComponents.includes(componentType)
  }

  static getAvailableTargets(sourceType: ExamComponentType, availableComponents: ExamComponentType[]): ExamComponentType[] {
    const defaultTargets = this.defaultMaps[sourceType] || []
    const explicitTargets = Object.keys(this.explicitMappings[sourceType] || {}) as ExamComponentType[]
    
    const allTargets = [...new Set([...defaultTargets, ...explicitTargets])]
    return allTargets.filter(target => this.isComponentAvailable(target, availableComponents))
  }
} 
