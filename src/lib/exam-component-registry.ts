import { OPTICPLUS_CARD_TYPES } from './opticplus-cards'
import { OPTITECH_CARD_TYPES } from './optitech-cards'
// @ts-nocheck
import { apiClient } from './api-client'
import { ExamComponentType } from './exam-field-mappings'
import { normalizeNpcExamData } from './npc-compatibility'
import { normalizeMaddoxRodExamData } from './maddox-compatibility'
import { PrismAxisCompatibility } from './prism-axis-compatibility'

const canonicalizeExamData = (data: Record<string, unknown>) =>
  PrismAxisCompatibility.normalizeExamData(
    normalizeMaddoxRodExamData(normalizeNpcExamData(data))
  )

const normalizeComponentFieldValue = (previous: unknown, rawValue: string): unknown => {
  const trimmed = typeof rawValue === "string" ? rawValue.trim() : rawValue
  if (trimmed === "") {
    if (previous === null) return null
    return undefined
  }
  if (typeof previous === "number") {
    const normalizedNumber = Number(String(trimmed).replace(",", "."))
    return Number.isFinite(normalizedNumber) ? normalizedNumber : previous
  }
  if (typeof previous === "boolean") {
    if (trimmed === "true" || trimmed === "1") return true
    if (trimmed === "false" || trimmed === "0") return false
    return previous
  }
  return rawValue
}

export interface ExamComponentConfig {
  name: string
  nameKey?: string
  component: () => Promise<any>
  icon?: string
  order?: number
  showInLayoutEditor?: boolean
  isRequired?: boolean
  validationRules?: Record<string, any>
}

export class ExamComponentRegistry {
  private components = new Map<ExamComponentType, ExamComponentConfig>()

  register<T = any>(
    type: ExamComponentType,
    config: ExamComponentConfig
  ) {
    this.components.set(type, config)
  }

  get(type: ExamComponentType): ExamComponentConfig | undefined {
    return this.components.get(type)
  }

  getConfig(type: ExamComponentType): ExamComponentConfig | undefined {
    return this.components.get(type)
  }

  getAll(): Map<ExamComponentType, ExamComponentConfig> {
    return this.components
  }

  getAllTypes(): ExamComponentType[] {
    return Array.from(this.components.keys())
  }

  matchExamComponentType(key: string): ExamComponentType | null {
    if (this.components.has(key as ExamComponentType)) {
      return key as ExamComponentType
    }
    const typesBySpecificity = Array.from(this.components.keys()).sort(
      (a, b) => b.length - a.length,
    )
    for (const type of typesBySpecificity) {
      if (key.startsWith(`${type}-`)) {
        return type
      }
    }
    return null
  }

  getLayoutEditorTypes(): ExamComponentType[] {
    return Array.from(this.components.entries())
      .filter(([, config]) => config.showInLayoutEditor === true)
      .sort(([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0))
      .map(([type]) => type)
  }

  createFieldChangeHandler<T>(
    _type: ExamComponentType,
    setFormData: (updater: (prev: T) => T) => void
  ) {
    return (field: keyof T, rawValue: string) => {
      setFormData(prev => {
        const current = {
          ...(prev as Record<string, unknown> || {})
        }
        const previousValue = current[field as string]
        const normalized = normalizeComponentFieldValue(previousValue, rawValue)
        if (normalized === undefined) {
          delete current[field as string]
        } else {
          current[field as string] = normalized
        }
        return current as T
      })
    }
  }

  async loadAllData(layoutInstanceId: number): Promise<Record<string, unknown>> {
    try {
      const response = await apiClient.getUnifiedExamData(layoutInstanceId)
      const data = canonicalizeExamData(response.data || Object.create(null))
      console.log(`DiopterAdjustmentPanel: Loaded data for layout ${layoutInstanceId}:`, data)
      return data
    } catch (error) {
      console.error('Error loading exam data:', error)
      return Object.create(null)
    }
  }

  prepareData(layoutInstanceId: number, formData: Record<string, unknown>): Record<string, unknown> {
      const dataToSave: Record<string, unknown> = {}
      const canonicalFormData = canonicalizeExamData(formData as Record<string, unknown>)
      
      for (const [key, data] of Object.entries(canonicalFormData)) {
        if (key === '__ui' && data && typeof data === 'object') {
          dataToSave[key] = data
          continue
        }

        if (data && typeof data === 'object') {
          // Handle special cases for notes and cover-test with multiple instances
          let componentType: ExamComponentType | null = null
          
          if (key.startsWith('notes-')) {
            componentType = 'notes'
          } else if (key.startsWith('cover-test-v2-')) {
            componentType = 'cover-test-v2'
          } else if (key.startsWith('cover-test-')) {
            componentType = 'cover-test'
          } else {
            // Check if it's a direct type or a type with a suffix (type-id)
            componentType = this.matchExamComponentType(key)
          }
          
          if (componentType) {
            // Fix the layout_instance_id to match the correct instance
            const fixedData: any = { ...data }
            if ('layout_instance_id' in fixedData) {
              fixedData.layout_instance_id = layoutInstanceId
            }
            // Filter out empty/placeholder Cover Test tabs and deleted ones
            if (componentType === 'cover-test') {
              if (fixedData && typeof fixedData === 'object') {
                if (fixedData.__deleted) {
                  continue
                }
                const meaningfulFields = ['deviation_type','deviation_direction','fv_1','fv_2','nv_1','nv_2']
                const hasContent = meaningfulFields.some(f => {
                  const v = (fixedData as any)[f]
                  return v !== undefined && v !== null && String(v).trim() !== ''
                })
                if (!hasContent) {
                  continue
                }
              }
            }
            if (componentType === 'old-refraction') {
              if (fixedData && typeof fixedData === 'object') {
                if (fixedData.__deleted) {
                  continue
                }
                const meaningfulFields = [
                  'r_sph', 'r_cyl', 'r_ax', 'r_pris', 'r_base', 'r_va', 'r_ad', 'r_j',
                  'l_sph', 'l_cyl', 'l_ax', 'l_pris', 'l_base', 'l_va', 'l_ad', 'l_j',
                  'comb_va', 'comb_j'
                ]
                const hasContent = meaningfulFields.some(f => {
                  const v = (fixedData as any)[f]
                  return v !== undefined && v !== null && String(v).trim() !== ''
                })
                if (!hasContent) {
                  continue
                }
              }
            }
            if (componentType === 'diopter-adjustment-panel') {
            }
            dataToSave[key] = fixedData
          }
        }
      }

      return dataToSave
  }

  async saveAllData(layoutInstanceId: number, formData: Record<string, unknown>): Promise<Record<string, unknown>> {
    const data = this.prepareData(layoutInstanceId, formData)
    const response = await apiClient.saveUnifiedExamData(layoutInstanceId, data)
    if (response.error) throw new Error(response.error)
    return data
  }
}

export const examComponentRegistry = new ExamComponentRegistry()

// Register all exam components with UI configuration only
// Note: Components will be imported dynamically when needed
// Saving drops cards that are not registered here. To retire a card from the layout editor,
// set showInLayoutEditor to false: layouts that already contain it still need it saved.

examComponentRegistry.register('old-ref', {
  name: 'רפרנס ישן',
  component: () => import('../components/exam/OldRefTab'),
  order: 1,
  showInLayoutEditor: false
})

examComponentRegistry.register('old-refraction', {
  name: 'רפרקציה ישנה',
  component: () => import('../components/exam/OldRefractionTab'),
  order: 2,
  showInLayoutEditor: true
})

examComponentRegistry.register('objective', {
  name: 'אובייקטיבי',
  component: () => import('../components/exam/ObjectiveTab'),
  order: 3,
  showInLayoutEditor: true
})

examComponentRegistry.register('subjective', {
  name: 'סובייקטיבי',
  component: () => import('../components/exam/SubjectiveTab'),
  order: 4,
  showInLayoutEditor: true
})

examComponentRegistry.register('addition', {
  name: 'תוספת',
  component: () => import('../components/exam/AdditionTab'),
  order: 5,
  showInLayoutEditor: true
})

examComponentRegistry.register('final-subjective', {
  name: 'סובייקטיבי סופי',
  component: () => import('../components/exam/FinalSubjectiveTab'),
  order: 6,
  showInLayoutEditor: true
})

examComponentRegistry.register('final-prescription', {
  name: 'מרשם סופי',
  component: () => import('../components/exam/FinalPrescriptionTab'),
  order: 7,
  showInLayoutEditor: true
})

examComponentRegistry.register('compact-prescription', {
  name: 'מרשם קומפקטי',
  component: () => import('../components/exam/CompactPrescriptionTab'),
  order: 8,
  showInLayoutEditor: false
})

examComponentRegistry.register('retinoscop', {
  name: 'רטינוסקופ',
  component: () => import('../components/exam/RetinoscopTab'),
  order: 9,
  showInLayoutEditor: true
})

examComponentRegistry.register('retinoscop-dilation', {
  name: 'רטינוסקופ הרחבה',
  component: () => import('../components/exam/RetinoscopDilationTab'),
  order: 10,
  showInLayoutEditor: true
})

examComponentRegistry.register('uncorrected-va', {
  name: 'ראייה ללא תיקון',
  component: () => import('../components/exam/UncorrectedVATab'),
  order: 11,
  showInLayoutEditor: true
})

examComponentRegistry.register('keratometer', {
  name: 'קרטומטר',
  component: () => import('../components/exam/KeratometerTab'),
  order: 12,
  showInLayoutEditor: true
})

examComponentRegistry.register('keratometer-full', {
  name: 'קרטומטר מלא',
  component: () => import('../components/exam/KeratometerFullTab'),
  order: 13,
  showInLayoutEditor: true
})

examComponentRegistry.register('corneal-topography', {
  name: 'טופוגרפיה קרנית',
  component: () => import('../components/exam/CornealTopographyTab'),
  order: 14,
  showInLayoutEditor: true
})

examComponentRegistry.register('schirmer-test', {
  name: 'בדיקת שירמר',
  component: () => import('../components/exam/SchirmerTestTab'),
  order: 15,
  showInLayoutEditor: true
})

examComponentRegistry.register('old-refraction-extension', {
  name: 'הרחבת רפרקציה ישנה',
  component: () => import('../components/exam/OldRefractionExtensionTab'),
  order: 16,
  showInLayoutEditor: true
})

examComponentRegistry.register('anamnesis', {
  name: 'היסטוריה רפואית ואופטית (אנמנזה)',
  component: () => import('../components/exam/AnamnesisTab'),
  order: 17,
  showInLayoutEditor: true
})

examComponentRegistry.register('notes', {
  name: 'הערות',
  component: () => import('../components/exam/ObservationTab'),
  order: 18,
  showInLayoutEditor: true
})

examComponentRegistry.register('contact-lens-diameters', {
  name: 'קוטר עדשות מגע',
  component: () => import('../components/exam/ContactLensDiametersTab'),
  order: 19,
  showInLayoutEditor: true
})

examComponentRegistry.register('contact-lens-details', {
  name: 'פרטי עדשות מגע',
  nameKey: 'contactLensDetails.title',
  component: () => import('../components/exam/ContactLensDetailsTab'),
  order: 20,
  showInLayoutEditor: true
})

examComponentRegistry.register('keratometer-contact-lens', {
  name: 'קרטומטר עדשות מגע',
  component: () => import('../components/exam/KeratometerContactLensTab'),
  order: 21,
  showInLayoutEditor: true
})

examComponentRegistry.register('contact-lens-exam', {
  name: 'בדיקת עדשות מגע',
  component: () => import('../components/exam/ContactLensExamTab'),
  order: 22,
  showInLayoutEditor: true
})

examComponentRegistry.register('contact-lens-order', {
  name: 'הזמנת עדשות מגע',
  component: () => import('../components/exam/ContactLensOrderTab'),
  order: 23,
  showInLayoutEditor: false
})

examComponentRegistry.register('old-contact-lenses', {
  name: 'עדשות מגע ישנות',
  component: () => import('../components/exam/OldContactLensesTab'),
  order: 24,
  showInLayoutEditor: true
})

// The same fields as the old lenses, for the lenses being fitted now.
examComponentRegistry.register('new-contact-lenses', {
  name: 'עדשות מגע חדשות',
  component: () => import('../components/exam/OldContactLensesTab'),
  order: 24.5,
  showInLayoutEditor: true
})

examComponentRegistry.register('over-refraction', {
  name: 'רפרקציה נוספת',
  component: () => import('../components/exam/OverRefractionTab'),
  order: 25,
  showInLayoutEditor: true
})

examComponentRegistry.register('sensation-vision-stability', {
  name: 'יציבות ראייה תחושתית',
  component: () => import('../components/exam/DiopterAdjustmentPanelTab'),
  order: 26,
  showInLayoutEditor: true
})

examComponentRegistry.register('fusion-range', {
  name: 'טווח פיוזיה',
  component: () => import('../components/exam/FusionRangeTab'),
  order: 27,
  showInLayoutEditor: true
})

examComponentRegistry.register('maddox-rod', {
  name: 'מוט מדוקס',
  component: () => import('../components/exam/MaddoxRodTab'),
  order: 28,
  showInLayoutEditor: true
})

examComponentRegistry.register('maddox-wing', {
  name: 'כנף מדוקס',
  component: () => import('../components/exam/MaddoxWingTab'),
  order: 28,
  showInLayoutEditor: true
})

examComponentRegistry.register('stereo-test', {
  name: 'בדיקת סטריאו',
  component: () => import('../components/exam/StereoTestTab'),
  order: 29,
  showInLayoutEditor: true
})

examComponentRegistry.register('rg', {
  name: 'RG',
  component: () => import('../components/exam/RGTab'),
  order: 30,
  showInLayoutEditor: true
})

examComponentRegistry.register('rg-balance', {
  name: 'R/G',
  component: () => import('../components/exam/RGBalanceTab'),
  order: 30,
  showInLayoutEditor: true
})

examComponentRegistry.register('ocular-motor-assessment', {
  name: 'הערכת תנועות עיניים',
  component: () => import('../components/exam/OcularMotorAssessmentTab'),
  order: 31,
  showInLayoutEditor: true
})

examComponentRegistry.register('cover-test', {
  name: 'בדיקת כיסוי (ישן)',
  component: () => import('../components/exam/CoverTestTab'),
  order: 32,
  showInLayoutEditor: false
})

examComponentRegistry.register('softoptic-cover-test', {
  name: 'בדיקת כיסוי SoftOptic',
  component: () => import('../components/exam/SoftOpticCoverTestTab'),
  order: 32,
  showInLayoutEditor: false
})

examComponentRegistry.register('softoptic-maddox-grid', {
  name: 'מוט מדוקס SoftOptic',
  component: () => import('../components/exam/SoftOpticMaddoxGridTab'),
  order: 32,
  showInLayoutEditor: false
})

// Imported SoftOptic exams only; not offered in the layout editor.
examComponentRegistry.register('softoptic-ocular-mot', {
  name: 'Ocular Mot. / ACC / CNP SoftOptic',
  component: () => import('../components/exam/SoftOpticOcularMotTab'),
  order: 32,
  showInLayoutEditor: false
})

examComponentRegistry.register('softoptic-rg', {
  name: 'R/G SoftOptic',
  component: () => import('../components/exam/SoftOpticRgTab'),
  order: 32,
  showInLayoutEditor: false
})

examComponentRegistry.register('softoptic-details', {
  name: 'SoftOptic',
  component: () => import('../components/exam/SoftOpticDetailsTab'),
  order: 32,
  showInLayoutEditor: false
})

examComponentRegistry.register('cover-test-v2', {
  name: 'בדיקת כיסוי',
  component: () => import('../components/exam/CoverTestV2Tab'),
  order: 32,
  showInLayoutEditor: true
})

examComponentRegistry.register('diopter-adjustment-panel', {
  name: 'פנל תיקון דיופטר',
  component: () => import('../components/exam/DiopterAdjustmentPanelTab'),
  order: 33,
  showInLayoutEditor: true
})

examComponentRegistry.register('npc', {
  name: 'NPC',
  component: () => import('../components/exam/NPCTab'),
  order: 34,
  showInLayoutEditor: true
})

// Faithful OptiTech glasses-check view; it owns no data and binds to the imported cards.
examComponentRegistry.register('optitech-glasses-check', {
  name: 'OptiTech glasses check',
  component: () => import('../components/exam/OptitechGlassesCheckCard'),
  showInLayoutEditor: false,
})

examComponentRegistry.register('optitech-contact-check', {
  name: 'OptiTech contact lens check',
  component: () => import('../components/exam/OptitechContactCheckCard'),
  showInLayoutEditor: false,
})

examComponentRegistry.register('optitech-vision-check', {
  name: 'OptiTech visual functions',
  component: () => import('../components/exam/OptitechVisionCheckCard'),
  showInLayoutEditor: false,
})

// Migration-only cards use the same JSON persistence as standard exam cards.
for (const type of OPTITECH_CARD_TYPES) {
  examComponentRegistry.register(type, {
    name: type,
    component: () => import('../components/exam/OptitechMigrationCard'),
    showInLayoutEditor: false,
  })
}

for (const type of OPTICPLUS_CARD_TYPES) {
  examComponentRegistry.register(type, { name: type, component: () => import('../components/exam/OpticPlusMigrationCard'), showInLayoutEditor: false })
}
