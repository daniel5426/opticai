import { Database } from 'better-sqlite3';

export interface Company {
  id?: number;
  name: string;
  owner_full_name: string;
  contact_email: string;
  contact_phone: string;
  logo_path?: string;
  address: string;
  primary_theme_color?: string;
  secondary_theme_color?: string;
  default_currency?: "ILS" | "USD" | "EUR";
  whatsapp_access_token?: string;
  whatsapp_phone_number_id?: string;
  whatsapp_business_account_id?: string;
  whatsapp_verify_token?: string;
  created_at?: string;
  updated_at?: string;
}

export interface Clinic {
  /** The logo printouts carry (the branch's, or its company's); only the record directory answers with it. */
  clinic_logo_path?: string | null;
  id?: number;
  company_id: number;
  name: string;
  location: string;
  phone_number?: string;
  email?: string;
  clinic_name?: string;
  clinic_position?: string;
  clinic_address?: string;
  clinic_city?: string;
  clinic_postal_code?: string;
  clinic_directions?: string;
  clinic_website?: string;
  manager_name?: string;
  license_number?: string;
  unique_id: string; // Auto-generated unique identifier for clinic entrance
  has_entry_pin?: boolean;
  entry_pin?: string;
  remove_entry_pin?: boolean;
  entry_pin_version?: number;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Client {
  company_id?: number;
  id?: number;
  clinic_id?: number; // Added for multi-clinic support
  first_name?: string;
  last_name?: string;
  gender?: string;
  national_id?: string;
  date_of_birth?: string;
  health_fund?: string;
  address_city?: string;
  address_street?: string;
  address_number?: string;
  postal_code?: string;
  phone_home?: string;
  phone_work?: string;
  phone_mobile?: string;
  additional_phone?: string;
  fax?: string;
  email?: string;
  service_center?: string;
  file_creation_date?: string;
  membership_end?: string;
  service_end?: string;
  price_list?: string;
  discount_percent?: number;
  blocked_checks?: boolean;
  blocked_credit?: boolean;
  send_notifications?: boolean;
  /** When a person last answered the offers question; null means never asked. */
  marketing_asked_at?: string | null;
  sorting_group?: string;
  referring_party?: string;
  file_location?: string;
  occupation?: string;
  status?: string;
  notes?: string;
  hidden_note?: string;
  profile_picture?: string;
  family_id?: number;
  family_role?: string;

  // AI-related fields
  ai_updated_date?: string;
  ai_data_updated_date?: string; // Only updated when AI-relevant data changes
  client_updated_date?: string;
  ai_exam_state?: string;
  ai_order_state?: string;
  ai_referral_state?: string;
  ai_contact_lens_state?: string;
  ai_appointment_state?: string;
  ai_file_state?: string;
  ai_medical_state?: string;
  merged_into_client_id?: number | null;
  merged_at?: string | null;
  merged_by_user_id?: number | null;
  merge_snapshot?: Record<string, unknown> | null;
}

export type SearchClientDetails = Pick<Client,
  | 'national_id' | 'phone_mobile' | 'phone_home' | 'phone_work'
  | 'additional_phone' | 'email' | 'date_of_birth' | 'health_fund'
  | 'address_city' | 'address_street' | 'address_number' | 'postal_code'
>;

export interface RecentClientVisit {
  id: number;
  user_id: number;
  clinic_id: number;
  client_id: number;
  visited_at: string;
  client?: Client;
}

export interface PrescriptionEyeCriteria {
  sph?: number;
  cyl?: number;
  ax?: number;
  add?: number;
  va?: string;
  pd?: number;
}

export interface PrescriptionSearchCriteria {
  prescription_kind?: "glasses" | "contact_lens";
  clinic_id?: number;
  right?: PrescriptionEyeCriteria;
  left?: PrescriptionEyeCriteria;
  limit?: number;
  offset?: number;
}

export interface PrescriptionSearchResult {
  client_id: number;
  client_full_name: string;
  national_id?: string | null;
  phone_mobile?: string | null;
  source_type: string;
  source_id: number;
  source_date?: string | null;
  card_type?: string | null;
  matched_eyes: string[];
}

export interface ClientMergeResult {
  canonical_client_id: number;
  merged_client_ids: number[];
  reassigned_counts: Record<string, number>;
}

export interface Family {
  id?: number;
  company_id?: number; // Added for multi-clinic/company support
  clinic_id?: number; // Added for multi-clinic support
  name: string;
  created_date?: string;
  notes?: string;
  member_count?: number;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name' | 'family_id' | 'family_role' | 'national_id' | 'phone_mobile' | 'email'>[];
}

export interface MedicalLog {
  company_id?: number;
  id?: number;
  client_id: number;
  clinic_id?: number; // Added for multi-clinic support
  user_id?: number;
  log_date?: string;
  log?: string;
}

export interface OpticalExam {
  clinic_name?: string | null;
  company_id?: number;
  id?: number;
  client_id: number;
  clinic_id?: number; // Added for multi-clinic support
  user_id?: number;
  exam_date?: string;
  test_name?: string;
  /** Read-only: the exam's layouts in tab order. Null is an imported part without a layout. */
  layout_names?: (string | null)[] | null;
  /** Read-only: what a renamed OptiTech exam was imported as. */
  source_test_name?: string | null;
  dominant_eye?: string | null;
  type?: 'opticlens' | 'exam' | 'contact_fit' | 'softoptic_contact_check' | 'softoptic_contact_order';
}

export interface NotesExam {
  id?: number;
  layout_instance_id: number;
  card_instance_id?: string;
  title?: string;
  note?: string;
}

export interface OldRefractionExam {
  id?: number;
  layout_instance_id: number;
  r_sph?: number | string;
  l_sph?: number | string;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_pris?: number;
  l_pris?: number;
  r_base?: number | string;
  l_base?: number | string;
  r_va?: number | string;
  l_va?: number | string;
  r_ad?: number;
  l_ad?: number;
  r_glasses_type?: string;
  l_glasses_type?: string;
  r_j?: number | string;
  l_j?: number | string;
  comb_j?: number | string;
  comb_va?: number | string;
}

export interface OldRefractionExtensionExam {
  id?: number;
  layout_instance_id: number;
  r_sph?: number | string;
  l_sph?: number | string;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_pr_h?: number;
  l_pr_h?: number;
  r_base_h?: string;
  l_base_h?: string;
  r_pr_v?: number;
  l_pr_v?: number;
  r_base_v?: string;
  l_base_v?: string;
  r_va?: number | string;
  l_va?: number | string;
  r_ad?: number;
  l_ad?: number;
  r_j?: number | string;
  l_j?: number | string;
  comb_j?: number | string;
  r_pd_far?: number;
  l_pd_far?: number;
  r_pd_close?: number;
  l_pd_close?: number;
  comb_va?: number | string;
  comb_pd_far?: number;
  comb_pd_close?: number;
  r_glasses_type?: string;
  l_glasses_type?: string;
}

export interface ObjectiveExam {
  id?: number;
  layout_instance_id: number;
  r_sph?: number;
  l_sph?: number;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_se?: number;
  l_se?: number;
}

export interface SubjectiveExam {
  id?: number;
  layout_instance_id: number;
  r_fa?: number;
  l_fa?: number;
  r_fa_tuning?: number;
  l_fa_tuning?: number;
  r_sph?: number;
  l_sph?: number;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_pris?: number;
  l_pris?: number;
  r_base?: number;
  l_base?: number;
  r_pr_h?: number;
  l_pr_h?: number;
  r_base_h?: string;
  l_base_h?: string;
  r_pr_v?: number;
  l_pr_v?: number;
  r_base_v?: string;
  l_base_v?: string;
  r_va?: number;
  l_va?: number;
  r_ph?: number;
  l_ph?: number;
  /** Near-vision J, kept for SoftOptic imports. */
  r_j?: string;
  l_j?: string;
  r_pd_close?: number;
  l_pd_close?: number;
  r_pd_far?: number;
  l_pd_far?: number;
  comb_va?: number;
  comb_fa?: number;
  comb_fa_tuning?: number;
  comb_pd_close?: number;
  comb_pd_far?: number;
}

export interface AdditionExam {
  id?: number;
  layout_instance_id: number;
  r_fcc?: number;
  l_fcc?: number;
  r_read?: number;
  l_read?: number;
  r_int?: number;
  l_int?: number;
  r_bif?: number;
  l_bif?: number;
  r_mul?: number;
  l_mul?: number;
  r_j?: number;
  l_j?: number;
  r_iop?: number;
  l_iop?: number;
  comb_j?: number;
}

export interface RetinoscopExam {
  id?: number;
  layout_instance_id: number;
  r_sph?: number;
  l_sph?: number;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_reflex?: string;
  l_reflex?: string;
  r_pd_far?: number;
  l_pd_far?: number;
  comb_pd_far?: number;
  r_pd_close?: number;
  l_pd_close?: number;
  comb_pd_close?: number;
  method?: string;
}

export interface RetinoscopDilationExam {
  id?: number;
  layout_instance_id: number;
  r_sph?: number;
  l_sph?: number;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_reflex?: string;
  l_reflex?: string;
  r_pd_far?: number;
  l_pd_far?: number;
  comb_pd_far?: number;
  r_pd_close?: number;
  l_pd_close?: number;
  comb_pd_close?: number;
  method?: string;
}

export interface FinalSubjectiveExam {
  id?: number;
  layout_instance_id: number;
  order_id?: number;
  r_sph?: number;
  l_sph?: number;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_pris?: number;
  l_pris?: number;
  r_base?: string;
  l_base?: string;
  r_pr_h?: number;
  l_pr_h?: number;
  r_base_h?: string;
  l_base_h?: string;
  r_pr_v?: number;
  l_pr_v?: number;
  r_base_v?: string;
  l_base_v?: string;
  r_va?: number;
  l_va?: number;
  r_j?: number;
  l_j?: number;
  r_pd_far?: number;
  l_pd_far?: number;
  r_pd_close?: number;
  l_pd_close?: number;
  comb_pd_far?: number;
  comb_pd_close?: number;
  comb_va?: number;
  comb_j?: number;
}

export interface FinalPrescriptionExam {
  id?: number;
  layout_instance_id?: number;
  order_id?: number;
  r_sph?: number;
  l_sph?: number;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_pris?: number;
  l_pris?: number;
  r_base?: string;
  l_base?: string;
  r_va?: string | number;
  l_va?: string | number;
  r_ad?: number;
  l_ad?: number;
  r_pd_far?: number;
  l_pd_far?: number;
  r_pd_close?: number;
  l_pd_close?: number;
  r_pd?: number;
  l_pd?: number;
  r_high?: number;
  l_high?: number;
  r_diam?: number;
  l_diam?: number;
  comb_va?: string | number;
  r_j?: string | number;
  l_j?: string | number;
  comb_j?: string | number;
  comb_pd_far?: number;
  comb_pd_close?: number;
  comb_pd?: number;
  comb_high?: number;
  add_type?: string;
  addition_add_sources?: Record<string, { r_ad?: number; l_ad?: number }>;
  /** Near/intermediate glasses: the addition type folded into SPH, with each eye's far SPH and addition. */
  sph_add_type?: string;
  /** "exam" when the addition came from an exam's Addition card. */
  sph_add_source?: string;
  r_sph_far?: number | string;
  l_sph_far?: number | string;
  r_sph_add?: number | string;
  l_sph_add?: number | string;
}

export interface CompactPrescriptionExam {
  id?: number;
  layout_instance_id?: number;
  referral_id?: number;
  r_sph?: number;
  l_sph?: number;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_pris?: number;
  l_pris?: number;
  r_base?: number;
  l_base?: number;
  r_va?: number;
  l_va?: number;
  r_ad?: number;
  l_ad?: number;
  r_pd?: number;
  l_pd?: number;
  comb_va?: number;
  comb_pd?: number;
}

export interface Order {
  company_id?: number;
  id?: number;
  client_id: number;
  clinic_id?: number; // Added for multi-clinic support
  order_date?: string;
  type?: string;
  dominant_eye?: string;
  user_id?: number;
  lens_id?: number;
  frame_id?: number;

  comb_va?: number;
  comb_high?: number;
  comb_pd?: number;
  order_status?: string;
  billing_id?: number;
  billing_total_after_discount?: number;
  billing_prepayment_amount?: number;
  billing_currency?: "ILS" | "USD" | "EUR";
  order_data?: Record<string, unknown>;
}

export interface ClientOrdersContext {
  latest_exam_id: number | null;
  latest_regular_order_id: number | null;
  latest_contact_order_id: number | null;
  latest_exam_add_sources: Record<string, unknown>;
}

 

export interface Referral {
  id?: number;
  client_id: number;
  clinic_id?: number; // Added for multi-clinic support
  user_id?: number;
  referral_notes: string;
  prescription_notes?: string;
  date?: string;
  type?: string;
  urgency_level?: string;
  recipient?: string;
  referral_data?: Record<string, unknown>;
  client_full_name?: string;
  examiner_name?: string;
}

export interface ReferralEye {
  id?: number;
  referral_id: number;
  eye: string;
  sph?: number;
  cyl?: number;
  ax?: number;
  pris?: number;
  base?: number;
  va?: number;
  add?: number;
  decent?: number;
  s_base?: number;
  high?: number;
  pd?: number;
}

/** A general calendar entry: free text at a time, with no client. */
export interface CalendarEvent {
  id?: number;
  clinic_id?: number;
  user_id?: number | null;
  date: string;
  time: string;
  duration: number;
  text: string;
  /** Added in Google Calendar (for example on a phone); changes here are sent back to Google. */
  from_google?: boolean;
}

export interface Appointment {
  calendar_sync_owned?: boolean;
  company_id?: number;
  id?: number;
  client_id: number;
  clinic_id?: number; // Added for multi-clinic support
  user_id?: number;
  date?: string;
  time?: string;
  duration?: number;
  exam_name?: string;
  exam_layout_id?: number | null;
  note?: string;
  google_calendar_event_id?: string;
  client_full_name?: string;
  examiner_name?: string;
  /** Whether the client confirmed they are coming; null or missing means unknown. */
  confirmed?: boolean | null;
  /** Whether the client arrived; null or missing means unknown. */
  arrived?: boolean | null;
}

export interface ContactLensDiameters {
  id?: number;
  layout_instance_id: number;
  pupil_diameter?: number;
  corneal_diameter?: number;
  eyelid_aperture?: number;

}

export interface OldContactLenses {
  id?: number;
  layout_instance_id: number;
  r_lens_type?: string;
  l_lens_type?: string;
  r_model?: string;
  l_model?: string;
  r_supplier?: string;
  l_supplier?: string;

  l_bc?: number | string;
  l_diam?: number;
  l_sph?: number;
  l_cyl?: number;
  l_ax?: number;
  l_va?: number;
  l_j?: number;

  r_bc?: number | string;
  r_diam?: number;
  r_sph?: number;
  r_cyl?: number;
  r_ax?: number;
  r_va?: number;
  r_j?: number;

  comb_va?: number;
  comb_j?: number;
}

export interface OverRefraction {
  id?: number;
  layout_instance_id: number;
  r_sph?: number;
  l_sph?: number;
  r_cyl?: number;
  l_cyl?: number;
  r_ax?: number;
  l_ax?: number;
  r_va?: number;
  l_va?: number;
  r_j?: number;
  l_j?: number;
  
  comb_va?: number;
  comb_j?: number;

  l_add?: number;
  r_add?: number;
  l_florescent?: string;
  r_florescent?: string;
  l_bio_m?: string;
  r_bio_m?: string;
}


export interface ContactLensDetails {
  id?: number;
  layout_instance_id: number;
  // contact details
  l_lens_type?: string;
  l_model?: string;
  l_supplier?: string;
  l_material?: string;
  l_color?: string;
  l_quantity?: number;
  l_order_quantity?: number;
  l_dx?: boolean;

  r_lens_type?: string;
  r_model?: string;
  r_supplier?: string;
  r_material?: string;
  r_color?: string;
  r_quantity?: number;
  r_order_quantity?: number;
  r_dx?: boolean;

}

export interface ContactLensOrderEntity {
  id?: number;
  client_id?: number;
  clinic_id?: number;
  order_date?: string;
  type?: string;
  order_data?: Record<string, unknown>;
  user_id?: number;

  l_lens_type?: string;
  l_model?: string;
  l_supplier?: string;
  l_material?: string;
  l_color?: string;
  l_quantity?: number;
  l_order_quantity?: number;
  l_dx?: boolean;

  r_lens_type?: string;
  r_model?: string;
  r_supplier?: string;
  r_material?: string;
  r_color?: string;
  r_quantity?: number;
  r_order_quantity?: number;
  r_dx?: boolean;
  supply_in_clinic_id?: number;
  order_status?: string;
  advisor?: string;
  deliverer?: string;
  delivery_date?: string;
  priority?: string;
  guaranteed_date?: string;
  approval_date?: string;
  cleaning_solution?: string;
  disinfection_solution?: string;
  rinsing_solution?: string;
  notes?: string;
  supplier_notes?: string;
  billing_id?: number;
  billing_total_after_discount?: number;
  billing_prepayment_amount?: number;
  billing_currency?: "ILS" | "USD" | "EUR";

}

export interface KeratometerContactLens {
  id?: number;
  layout_instance_id: number;
  // k values
  l_rh?: number;
  l_rv?: number;
  l_avg?: number;
  l_cyl?: number;
  l_ax?: number;
  l_ecc?: number;

  r_rh?: number;
  r_rv?: number;
  r_avg?: number;
  r_cyl?: number;
  r_ax?: number;
  r_ecc?: number;
}

export interface ContactLensExam {
  id?: number;
  layout_instance_id: number;
  comb_va?: number | string;
  comb_j?: number | string;
  r_type?: string;
  l_type?: string;
  r_model?: string;
  l_model?: string;
  // exam
  l_bc?: number | string;
  l_oz?: number;
  l_diam?: number;
  l_sph?: number | string;
  l_cyl?: number;
  l_ax?: number;
  l_read_ad?: number | string;
  l_va?: number | string;
  l_j?: number | string;

  r_bc?: number | string;
  r_oz?: number;
  r_diam?: number;
  r_sph?: number | string;
  r_cyl?: number;
  r_ax?: number;
  r_read_ad?: number | string;
  r_va?: number | string;
  r_j?: number | string;
}


export interface ContactLensOrder {
  company_id?: number;
  id?: number;
  layout_instance_id?: number;
  clinic_id?: number;
  supply_in_clinic_id?: number;
  order_status?: string;
  advisor?: string;
  deliverer?: string;
  delivery_date?: string;
  priority?: string;
  guaranteed_date?: string;
  approval_date?: string;
  cleaning_solution?: string;
  disinfection_solution?: string;
  rinsing_solution?: string;
}

export interface Billing {
  line_subtotal_offset?: number | null;
  line_total_offset?: number | null;
  id?: number;
  order_id?: number;
  contact_lens_id?: number;
  total_before_discount?: number;
  discount_amount?: number;
  discount_percent?: number;
  total_after_discount?: number;
  prepayment_amount?: number;
  installment_count?: number;
  notes?: string;
  currency?: "ILS" | "USD" | "EUR";
}

export interface BillingPayment {
  id?: number;
  billing_id?: number;
  amount: number;
  paid_at: string;
  kind?: "payment" | "adjustment";
  created_at?: string;
  currency?: "ILS" | "USD" | "EUR";
}

export interface OrderLineItem {
  source_entry_id?: number | null;
  source_slot?: string | null;
  id?: number;
  billings_id: number;
  sku?: string;
  description?: string;
  supplied_by?: string;
  supplied?: boolean;
  price?: number;
  quantity?: number;
  discount_percent?: number | null;
  manually_edited?: boolean;
  discount?: number;
  line_total?: number;
  currency?: "ILS" | "USD" | "EUR";
}

export interface Settings {
  id?: number;
  clinic_id?: number; // Added for multi-clinic support

  // Customization
  clinic_logo_path?: string;
  primary_theme_color?: string;
  secondary_theme_color?: string;

  // Work Configuration
  work_start_time?: string;
  work_end_time?: string;
  appointment_duration?: number; // in minutes
  working_days?: string; // JSON string of array of working days
  break_start_time?: string;
  break_end_time?: string;
  max_appointments_per_day?: number;
  va_test_distance?: number;
  quick_pick_enabled?: boolean;

  // Email Configuration

  created_at?: string;
  updated_at?: string;
}

export interface User {
  id?: number;
  company_id?: number;
  clinic_id?: number; // Added for multi-clinic support (null for global users)
  full_name?: string;
  username: string;
  email?: string;
  phone?: string;
  password?: string | null;
  has_password?: boolean;
  role_level?: 1 | 2 | 3 | 4;
  is_active?: boolean;
  profile_picture?: string;
  primary_theme_color?: string;
  secondary_theme_color?: string;
  theme_preference?: 'light' | 'dark' | 'system';
  google_account_connected?: boolean;
  google_account_email?: string;
  google_access_token?: string;
  google_refresh_token?: string;
  google_calendar_sync_enabled?: boolean;
  va_format?: 'meter' | 'decimal';
  cyl_format?: 'minus' | 'plus';
  system_vacation_dates?: string[];
  added_vacation_dates?: string[];
  sync_subjective_to_final_subjective?: boolean;
  import_order_to_old_refraction_default?: boolean;
  clinical_auto_advance_enabled?: boolean;
  auth_provider?: 'email' | 'google';
  created_at?: string;
  updated_at?: string;
}

export interface Chat {
  id?: number;
  clinic_id?: number; // Added for multi-clinic support
  title: string;
  created_at?: string;
  updated_at?: string;
}

export interface ChatMessage {
  id?: number;
  chat_id: number;
  type: 'user' | 'ai';
  content: string;
  timestamp?: string;
  data?: string; // JSON string for additional data
}

export interface EmailLog {
  id?: number;
  appointment_id: number;
  email_address: string;
  sent_at?: string;
  success: boolean;
  error_message?: string;
}

export interface LookupSupplier {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupClinic {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupOrderType {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupReferralType {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupLensModel {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupColor {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupMaterial {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupCoating {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupGlassesType {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

/** An appointment type or an exam name. One with a layout_id comes from that exam layout and cannot be changed in the list. */
export interface LookupAppointmentExamType {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
  layout_id?: number | null;
}

export interface LookupManufacturer {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupFrameModel {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupContactLensType {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupContactEyeLensType {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupContactEyeMaterial {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupContactLensModel {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupCleaningSolution {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupDisinfectionSolution {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupRinsingSolution {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupManufacturingLab {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupAdvisor {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupVAMeter {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface LookupVADecimal {
  id?: number;
  clinic_id?: number;
  name: string;
  created_at?: string;
}

export interface File {
  company_id?: number;
  id?: number;
  client_id: number;
  clinic_id?: number; // Added for multi-clinic support
  file_name: string;
  original_file_name?: string;
  file_size?: number;
  file_type?: string;
  upload_date?: string;
  uploaded_by?: number;
  notes?: string;
  client_full_name?: string;
}

export interface ExamLayout {
  id?: number;
  clinic_id?: number; // Added for multi-clinic support
  name: string;
  layout_data: string; // JSON string of layout configuration with custom widths
  is_default?: boolean;
  is_active?: boolean;
  sort_index?: number;
  parent_layout_id?: number | null;
  is_group?: boolean;
  appointment_duration?: number | null;
  appointment_color?: string | null;
  type?: string;
  seed_key?: string | null;
  seed_version?: number | null;
  is_seeded_default?: boolean;
  children?: ExamLayout[];
  created_at?: string;
  updated_at?: string;
}

export type ExamLayoutActivations = Record<number, Record<number, boolean>>;

export interface ExamLayoutInstance {
  id?: number;
  exam_id: number;
  layout_id?: number | null;
  is_active?: boolean;
  order?: number;
  layout_data?: string;
  created_at?: string;
  updated_at?: string;
}

export interface UncorrectedVAExam {
  id?: number;
  layout_instance_id: number;
  r_fv?: string;
  l_fv?: string;
  r_iv?: string;
  l_iv?: string;
  r_nv_j?: string;
  l_nv_j?: string;
}

export interface KeratometerExam {
  id?: number;
  layout_instance_id: number;
  r_k1?: number;
  r_k2?: number;
  r_axis?: number;
  l_k1?: number;
  l_k2?: number;
  l_axis?: number;
  /** Diopter readings kept beside the mm values (r_k1 etc.), so neither is recomputed from the other. */
  r_k1_d?: number;
  r_k2_d?: number;
  l_k1_d?: number;
  l_k2_d?: number;
}

export interface KeratometerFullExam {
  id?: number;
  layout_instance_id: number;
  r_dpt_k1?: number;
  r_dpt_k2?: number;
  l_dpt_k1?: number;
  l_dpt_k2?: number;
  r_mm_k1?: number;
  r_mm_k2?: number;
  l_mm_k1?: number;
  l_mm_k2?: number;
  r_mer_k1?: number;
  r_mer_k2?: number;
  l_mer_k1?: number;
  l_mer_k2?: number;
  r_astig?: boolean;
  l_astig?: boolean;
}

export interface CornealTopographyExam {
  id?: number;
  layout_instance_id: number;
  l_note?: string;
  r_note?: string;
  title?: string;
}

export interface AnamnesisExam {
  id?: number;
  layout_instance_id: number;
  medications?: string;
  allergies?: string;
  family_history?: string;
  previous_treatments?: string;
  lazy_eye?: string;
  contact_lens_wear?: boolean;
  started_wearing_since?: string;
  stopped_wearing_since?: string;
  contact_lens_type?: string;
  additional_notes?: string;
}

export interface CoverTestExam {
  id?: number;
  layout_instance_id: number;
  card_instance_id?: string;
  card_id?: string;
  tab_index?: number;
  deviation_type?: string;
  deviation_direction?: string;
  fv_1?: number;
  fv_2?: number;
  nv_1?: number;
  nv_2?: number;
}

export interface SoftOpticCoverTestExam {
  id?: number;
  layout_instance_id: number;
  card_instance_id?: string;
  fv_exo_phoria?: number | string;
  nv_exo_phoria?: number | string;
  fv_eso_phoria?: number | string;
  nv_eso_phoria?: number | string;
  fv_exo_tropia_eye?: string;
  fv_exo_tropia?: number | string;
  nv_exo_tropia_eye?: string;
  nv_exo_tropia?: number | string;
  fv_eso_tropia_eye?: string;
  fv_eso_tropia?: number | string;
  nv_eso_tropia_eye?: string;
  nv_eso_tropia?: number | string;
  fv_hyper_phoria_eye?: string;
  fv_hyper_phoria?: number | string;
  nv_hyper_phoria_eye?: string;
  nv_hyper_phoria?: number | string;
  fv_hyper_tropia_eye?: string;
  fv_hyper_tropia?: number | string;
  nv_hyper_tropia_eye?: string;
  nv_hyper_tropia?: number | string;
}

export interface SoftOpticMaddoxGridExam {
  id?: number;
  layout_instance_id: number;
  card_instance_id?: string;
  fv_exo_phoria?: number | string;
  nv_exo_phoria?: number | string;
  fv_eso_phoria?: number | string;
  nv_eso_phoria?: number | string;
  fv_exo_tropia_eye?: string;
  fv_exo_tropia?: number | string;
  nv_exo_tropia_eye?: string;
  nv_exo_tropia?: number | string;
  fv_eso_tropia_eye?: string;
  fv_eso_tropia?: number | string;
  nv_eso_tropia_eye?: string;
  nv_eso_tropia?: number | string;
  fv_hyper_phoria_eye?: string;
  fv_hyper_phoria?: number | string;
  nv_hyper_phoria_eye?: string;
  nv_hyper_phoria?: number | string;
}

/** OpticSoft's Bino row (imported SoftOptic exams only): Ocular Mot., ACC R / L and CNP. */
export interface SoftOpticOcularMotExam {
  id?: number;
  layout_instance_id: number;
  card_instance_id?: string;
  ocular_motility?: string;
  acc_r?: number | string;
  acc_l?: number | string;
  cnp_cm?: number | string;
  cnp_eye?: string;
}

/** OpticSoft fields without a Prysm card (imported SoftOptic exams only); see softoptic-details.ts. */
export interface SoftOpticDetailsExam {
  id?: number;
  layout_instance_id: number;
  card_instance_id?: string;
  [field: string]: unknown;
}

/** OpticSoft's R/G section (imported SoftOptic exams only): status and the prism for fusion. */
export interface SoftOpticRgExam {
  id?: number;
  layout_instance_id: number;
  card_instance_id?: string;
  rg_status?: "suppression" | "fusion" | "diplopia" | "";
  suppressed_eye?: string;
  pr_h?: number | string;
  base_h?: string;
  pr_v?: number | string;
  base_v?: string;
}

export interface CoverTestV2Exam {
  id?: number;
  layout_instance_id: number;
  cc_far_horizontal_prism?: number;
  cc_far_horizontal_deviation?: string;
  cc_near_horizontal_prism?: number;
  cc_near_horizontal_deviation?: string;
  cc_far_vertical_prism?: number;
  cc_far_vertical_deviation?: string;
  cc_near_vertical_prism?: number;
  cc_near_vertical_deviation?: string;
  sc_far_horizontal_prism?: number;
  sc_far_horizontal_deviation?: string;
  sc_near_horizontal_prism?: number;
  sc_near_horizontal_deviation?: string;
  sc_far_vertical_prism?: number;
  sc_far_vertical_deviation?: string;
  sc_near_vertical_prism?: number;
  sc_near_vertical_deviation?: string;
}

export interface DiopterAdjustmentPanel {
  id?: number;
  layout_instance_id: number;
  right_diopter?: number;
  left_diopter?: number;
}

export interface SchirmerTestExam {
  id?: number;
  layout_instance_id: number;
  r_mm?: number;
  l_mm?: number;
  r_but?: number;
  l_but?: number;
}

export interface OldRefExam {
  id?: number;
  layout_instance_id: number;
  role?: string;
  source?: string;
  contacts?: string;
}

export interface WorkShift {
  id?: number;
  user_id: number;
  start_time: string;
  end_time?: string;
  duration_minutes?: number;
  date: string;
  status: 'active' | 'completed' | 'cancelled';
  created_at?: string;
  updated_at?: string;
}

export interface Campaign {
  id?: number;
  clinic_id?: number; // Added for multi-clinic support
  name: string;
  filters: string; // JSON string of filter conditions
  email_enabled: boolean;
  email_content: string;
  sms_enabled: boolean;
  sms_content: string;
  active: boolean;
  active_since?: string;
  mail_sent?: boolean;
  sms_sent?: boolean;
  emails_sent_count?: number; // Total number of emails sent by this campaign
  sms_sent_count?: number; // Total number of SMS sent by this campaign
  created_at?: string;
  // Cycle time fields
  cycle_type?: 'daily' | 'monthly' | 'yearly' | 'custom';
  cycle_custom_days?: number; // For custom cycle type
  last_executed?: string; // ISO date string of last execution
  execute_once_per_client?: boolean;
}

export interface CampaignClientExecution {
  id?: number;
  campaign_id: number;
  client_id: number;
  executed_at?: string;
}

export interface SensationVisionStabilityExam {
  id?: number;
  layout_instance_id: number;
  r_sensation?: string;
  l_sensation?: string;
  r_vision?: string;
  l_vision?: string;
  r_stability?: string;
  l_stability?: string;
  r_movement?: string;
  l_movement?: string;
  r_recommendations?: string;
  l_recommendations?: string;
}

export interface FusionRangeExam {
  id?: number;
  layout_instance_id: number;
  fv_base_in?: number;
  fv_base_in_recovery?: number;
  fv_base_out?: number;
  fv_base_out_recovery?: number;
  nv_base_in?: number;
  nv_base_in_recovery?: number;
  nv_base_out?: number;
  nv_base_out_recovery?: number;
}

export interface MaddoxRodExam {
  id?: number;
  layout_instance_id: number;
  schema_version?: 2;
  with_horizontal_prism?: number | string;
  with_horizontal_direction?: string;
  with_vertical_prism?: number | string;
  with_vertical_direction?: string;
  without_horizontal_prism?: number | string;
  without_horizontal_direction?: string;
  without_vertical_prism?: number | string;
  without_vertical_direction?: string;
}

export interface StereoTestExam {
  id?: number;
  layout_instance_id: number;
  fly_result?: boolean;
  circle_score?: number;
  circle_max?: number;
  circle_9_score?: number;
  circle_3_score?: number;
}

export interface RGExam {
  id?: number;
  layout_instance_id: number;
  rg_status?: "suppression" | "fusion" | "diplopia";
  suppressed_eye?: "R" | "G" | null;
}

export interface RGBalanceExam {
  id?: number;
  layout_instance_id: number;
  r_green?: number | string;
  r_equal?: number | string;
  r_red?: number | string;
  l_green?: number | string;
  l_equal?: number | string;
  l_red?: number | string;
}

export interface MaddoxWingExam {
  id?: number;
  layout_instance_id: number;
  exo_phoria?: number | string;
  eso_phoria?: number | string;
  hyper_phoria?: number | string;
  hyper_eye?: "R" | "L" | string;
  near_vision?: boolean;
}

export interface OcularMotorAssessmentExam {
  id?: number;
  layout_instance_id: number;
  ocular_motility?: string;
  acc_od?: number;
  acc_os?: number;
  npc_break?: number;
  npc_recovery?: number;
}

export interface NPCExam {
  id?: number;
  layout_instance_id: number;
  ocular_motility?: string;
  eye_out_at_break?: "OS Out" | "OD Out" | "OU Out" | "None";
  npc_break?: number;
  npc_recovery?: number;
}
