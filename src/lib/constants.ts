export const INDIAN_STATES = [
  "Andaman and Nicobar Islands",
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Lakshadweep",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal"
];

export const BRIDAL_TASSEL_ORG_ID = '4645560a-6215-4d92-bbad-a966dbae8ed6'

// Orgs where only the assigned employee opening a lead/chat marks it as seen
export const EMPLOYEE_ONLY_READ_ORG_IDS = new Set<string>([
  BRIDAL_TASSEL_ORG_ID,
])

export function isEmployeeOnlyReadOrg(orgId?: string | null): boolean {
  return Boolean(orgId && EMPLOYEE_ONLY_READ_ORG_IDS.has(orgId))
}

export function canMarkConversationRead(params: {
  orgId?: string | null
  role?: string | null
  userId?: string | null
  assignedTo?: string | null
}): boolean {
  if (!isEmployeeOnlyReadOrg(params.orgId)) return true
  const isStaffEmployee = params.role !== 'owner' && params.role !== 'admin'
  return Boolean(isStaffEmployee && params.userId && params.assignedTo === params.userId)
}

export const SNEHA_BINDU_ORG_ID = '871fe30e-7f83-4809-97d5-e4177fbbce0b'

export function isSnehaBinduOrg(orgId?: string | null): boolean {
  return orgId === SNEHA_BINDU_ORG_ID
}

const ASSIGN_MODE_START = '__SNEHA_ASSIGN_MODE__='
const ASSIGN_MODE_END = '__END_ASSIGN_MODE__'
const ASSIGN_MODE_REGEX = /__SNEHA_ASSIGN_MODE__=[\s\S]*?__END_ASSIGN_MODE__/g

export type AssignmentMode = 'round_robin' | 'manual'

export function parseAssignmentMode(prompt?: string | null): AssignmentMode {
  if (!prompt || !prompt.includes(ASSIGN_MODE_START)) return 'round_robin'
  try {
    const raw = prompt.split(ASSIGN_MODE_START)[1]?.split(ASSIGN_MODE_END)[0]?.trim()
    return raw === 'manual' ? 'manual' : 'round_robin'
  } catch {
    return 'round_robin'
  }
}

export function setAssignmentModeInPrompt(prompt: string | null | undefined, mode: AssignmentMode): string {
  const cleaned = (prompt || '').replace(ASSIGN_MODE_REGEX, '').trim()
  const tag = `${ASSIGN_MODE_START}${mode}${ASSIGN_MODE_END}`
  return cleaned ? `${cleaned}\n${tag}` : tag
}

const SHOW_ALL_TOKEN = '|show_all:1'

export function parseUserShowAll(orgId?: string | null, avatar?: string | null): boolean {
  if (!isSnehaBinduOrg(orgId)) return false
  return Boolean(avatar && avatar.includes(SHOW_ALL_TOKEN))
}

export function stripShowAllFromAvatar(avatar?: string | null): string {
  if (!avatar) return ''
  return avatar.replace(/\|show_all:1/g, '').trim()
}

export function setUserAvatarShowAll(avatar: string | null | undefined, showAll: boolean): string | null {
  const base = stripShowAllFromAvatar(avatar)
  if (!showAll) return base || null
  return `${base}${SHOW_ALL_TOKEN}`
}

export const VOICE_RATE_PER_MINUTE = 3.5
export const VOICE_DURATION_BUFFER_SECONDS = 15

export function getEffectiveCallDuration(rawDurationSeconds?: number | null, leadDetails?: any): {
  aiSeconds: number
  humanSeconds: number
  rawTotalSeconds: number
  bufferedTotalSeconds: number
} {
  const aiFromMeta = Number(leadDetails?.ai_duration_seconds || 0)
  const humanFromMeta = Number(leadDetails?.human_duration_seconds || 0)
  const rawField = Math.max(0, Number(rawDurationSeconds || 0))

  const aiSeconds = aiFromMeta > 0 ? aiFromMeta : rawField
  const humanSeconds = Math.max(0, humanFromMeta)
  const combinedFromMeta = aiFromMeta > 0 || humanFromMeta > 0 ? aiSeconds + humanSeconds : rawField
  const rawTotalSeconds = Math.max(rawField, combinedFromMeta)
  const bufferedTotalSeconds = rawTotalSeconds > 0 ? rawTotalSeconds + VOICE_DURATION_BUFFER_SECONDS : 0

  return { aiSeconds, humanSeconds, rawTotalSeconds, bufferedTotalSeconds }
}
