export type EmployeeReportCategory =
  | 'osmo_dealer'
  | 'dealer'
  | 'customer'
  | 'technician'
  | 'unfiltered'
  | 'dead_lead'

export interface ScenarioFieldDef {
  key: string
  label: string
  type: 'text' | 'number' | 'select' | 'textarea' | 'date'
  placeholder?: string
  options?: string[]
  required?: boolean
}

export interface ScenarioConfig {
  key: EmployeeReportCategory
  label: string
  shortLabel: string
  description: string
  badgeClass: string
  fields: ScenarioFieldDef[]
}

export const EMPLOYEE_REPORT_SCENARIOS: ScenarioConfig[] = [
  {
    key: 'customer',
    label: 'Customer / RO Service Visit',
    shortLabel: 'Customer',
    description: 'RO installation, repair, filter change, AMC, or customer demo',
    badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    fields: [
      {
        key: 'visit_type',
        label: 'Service / Visit Type',
        type: 'select',
        options: ['RO Service / Repair', 'New Installation', 'Filter / Membrane Change', 'AMC Checkup', 'Demo / Inquiry', 'Complaint Visit'],
        required: true,
      },
      { key: 'machine_model', label: 'RO Model / Product', type: 'text', placeholder: 'e.g. Osmo Qnox Alkaline RO' },
      { key: 'tds_reading', label: 'TDS Reading (ppm)', type: 'text', placeholder: 'e.g. Input 650 / Output 48' },
      { key: 'amount_collected', label: 'Amount Collected (₹)', type: 'number', placeholder: '0' },
      { key: 'work_done', label: 'Issue / Work Done', type: 'textarea', placeholder: 'Describe issue found and work completed...' },
      { key: 'next_followup_date', label: 'Next Follow-up Date', type: 'date' },
    ],
  },
  {
    key: 'dealer',
    label: 'Dealer / Retailer Visit',
    shortLabel: 'Dealer',
    description: 'Prospecting or meeting general RO dealers, retailers, and shops',
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    fields: [
      { key: 'shop_name', label: 'Shop / Business Name', type: 'text', placeholder: 'e.g. Sharma Aqua Care', required: true },
      { key: 'contact_person', label: 'Owner / Contact Person', type: 'text', placeholder: 'Person met at shop' },
      { key: 'current_brands', label: 'Current Brands Sold', type: 'text', placeholder: 'e.g. Kent, Aquaguard, Local' },
      {
        key: 'interest_level',
        label: 'Interest Level',
        type: 'select',
        options: ['Hot - Ready to Order', 'Warm - Interested', 'Needs Follow-up', 'Catalog Given', 'Not Interested'],
      },
      { key: 'order_discussion', label: 'Order / Pricing Discussion', type: 'textarea', placeholder: 'Quantity, models, dealer rate discussed...' },
      { key: 'next_followup_date', label: 'Next Follow-up Date', type: 'date' },
    ],
  },
  {
    key: 'osmo_dealer',
    label: 'Authorized Osmo Dealer Visit',
    shortLabel: 'Osmo Dealer',
    description: 'Existing Osmo RO partner check-in, stock, order, or branding',
    badgeClass: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border-purple-200 dark:border-purple-800',
    fields: [
      { key: 'shop_name', label: 'Outlet / Dealer Name', type: 'text', placeholder: 'Authorized outlet name', required: true },
      {
        key: 'stock_status',
        label: 'Current Stock Status',
        type: 'select',
        options: ['Well Stocked', 'Low Stock', 'Out of Stock', 'Order Placed'],
      },
      { key: 'order_requirement', label: 'Order Requirement', type: 'text', placeholder: 'e.g. 10 units Qnox, 25 filters' },
      { key: 'payment_status', label: 'Payment / Pending Balance', type: 'text', placeholder: 'e.g. Paid / ₹15,000 pending' },
      { key: 'branding_check', label: 'Display / Branding Check', type: 'select', options: ['Good', 'Needs Banner / Board', 'Needs Standee', 'Not Checked'] },
      { key: 'support_needed', label: 'Issues / Support Needed', type: 'textarea', placeholder: 'Warranty, service, delivery, or marketing needs...' },
      { key: 'next_followup_date', label: 'Next Follow-up Date', type: 'date' },
    ],
  },
  {
    key: 'technician',
    label: 'Technician / Mechanic Visit',
    shortLabel: 'Technician',
    description: 'Meeting RO technicians, installers, or service engineers',
    badgeClass: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200 dark:border-blue-800',
    fields: [
      { key: 'service_area', label: 'Service Area / Territory', type: 'text', placeholder: 'e.g. Ludhiana West, Model Town' },
      { key: 'experience', label: 'Experience / Team Size', type: 'text', placeholder: 'e.g. 5 years, 2 helpers' },
      {
        key: 'partnership_interest',
        label: 'Association Interest',
        type: 'select',
        options: ['Ready to Partner', 'Interested', 'Freelance / On-Call', 'Not Interested'],
      },
      { key: 'spare_parts_needed', label: 'Spare Parts / Tools Discussed', type: 'text', placeholder: 'e.g. Membranes, pumps, SMPS' },
      { key: 'next_followup_date', label: 'Next Follow-up Date', type: 'date' },
    ],
  },
  {
    key: 'unfiltered',
    label: 'General / Other Visit',
    shortLabel: 'Unfiltered',
    description: 'Other field visit or undefined contact',
    badgeClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    fields: [
      { key: 'visit_purpose', label: 'Visit Purpose', type: 'text', placeholder: 'Why did you visit?', required: true },
      { key: 'area_landmark', label: 'Area / Landmark', type: 'text', placeholder: 'Nearby landmark or market' },
      { key: 'next_followup_date', label: 'Next Follow-up Date', type: 'date' },
    ],
  },
  {
    key: 'dead_lead',
    label: 'Dead Lead / Closed Check',
    shortLabel: 'Dead Lead',
    description: 'Mark unreachable, closed, or non-interested record after visit',
    badgeClass: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    fields: [
      { key: 'closure_reason', label: 'Reason', type: 'select', options: ['Shop Closed', 'Already Bought Competitor', 'Not Interested', 'Wrong Number', 'Duplicate', 'Other'], required: true },
      { key: 'area_landmark', label: 'Area / Landmark', type: 'text', placeholder: 'Optional location detail' },
    ],
  },
]

const VALID_CATEGORIES = new Set<string>(EMPLOYEE_REPORT_SCENARIOS.map(s => s.key))

export function normalizeReportCategory(raw?: string | null): EmployeeReportCategory {
  if (!raw) return 'unfiltered'
  const val = String(raw).trim().toLowerCase().replace(/\s+/g, '_')
  if (val === 'dead' || val === 'deadlead' || val === 'dead_leads') return 'dead_lead'
  if (val === 'osmo_deler') return 'osmo_dealer'
  if (val === 'deler' || val === 'retailer' || val === 'distributor') return 'dealer'
  if (val === 'consumer' || val === 'client' || val === 'end_user') return 'customer'
  if (val === 'mechanic' || val === 'fitter' || val === 'service_engineer') return 'technician'
  if (VALID_CATEGORIES.has(val)) return val as EmployeeReportCategory
  return 'unfiltered'
}

export function getScenarioConfig(category?: string | null): ScenarioConfig {
  const key = normalizeReportCategory(category)
  return EMPLOYEE_REPORT_SCENARIOS.find(s => s.key === key) || EMPLOYEE_REPORT_SCENARIOS[4]
}

export function getPhoneLast10(raw: unknown): string {
  return String(raw || '').replace(/\D/g, '').slice(-10)
}
