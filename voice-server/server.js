// Standalone Real-time WebSocket Audio Streaming Server Gateway
// Integrates Twilio/WebRTC clients with Gemini Multimodal Live API
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const dotenv = require('dotenv');
const nodemailer = require('nodemailer');

// Load environment variables from Next.js .env.local file
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

const { createClient } = require('@supabase/supabase-js');
const { mulawToPcm16, pcm24ToMulaw, pcm16ToMulaw, pcm8ToPcm16, pcm24ToPcm8 } = require('./src/lib/audio/transcoder');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

const PORT = process.env.PORT || 5050;

// Initialize Supabase Client with service role to bypass RLS for logging
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
let supabase = null;

if (supabaseUrl && supabaseServiceKey) {
  supabase = createClient(supabaseUrl, supabaseServiceKey);
  console.log('[Supabase] Client initialized successfully.');
} else {
  console.warn('[Supabase] Warning: Missing credentials. Call logs will not be persisted.');
}

// Active campaigns map to track running dialing loops
const activeCampaigns = new Map();
let activeCallsCount = 0; // Global counter to track concurrent call streams
const activeCallContexts = new Map(); // Map to store call-specific lead context (e.g. from n8n)
const activeCallContextsByPhone = new Map(); // Map to resolve context via customer phone number fallback
const pendingCallRecordings = new Map(); // Map to cache recording URLs to resolve race condition
const callDebugLogs = new Map(); // Map to store programmatic recording debug logs
let geminiKeyIndex = 0; // Index for round-robin Gemini API key rotation

// Helper to format target transfer numbers to E.164 format
function formatTransferNumber(number, defaultCallerId = '') {
  if (!number) return number;
  let cleaned = number.replace(/[^\d+]/g, '');
  if (cleaned.length === 10 && !cleaned.startsWith('+')) {
    let countryCode = '+91'; // Default country code
    const callerSource = defaultCallerId || process.env.PLIVO_CALLER_ID || process.env.VOBIZ_CALLER_ID || '';
    if (callerSource) {
      const cleanedCaller = callerSource.replace(/[^\d+]/g, '');
      if (cleanedCaller.startsWith('+')) {
        const prefix = cleanedCaller.slice(0, -10);
        if (prefix) countryCode = prefix;
      } else if (cleanedCaller.length > 10) {
        countryCode = '+' + cleanedCaller.slice(0, -10);
      }
    }
    cleaned = countryCode + cleaned;
  } else if (!cleaned.startsWith('+') && cleaned.length > 10) {
    cleaned = '+' + cleaned;
  }
  return cleaned;
}

// Helper to identify dummy/hallucinated phone numbers
function isDummyPhoneNumber(phone) {
  if (!phone) return true;
  // Remove non-digit characters
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits || digits.length < 8) return true;
  
  // Check common dummy sequences
  const dummySequences = [
    '123456789',
    '987654321',
    '012345678',
    '876543210',
    '1234567890',
    '9876543210',
    '5555555',
    '55501'
  ];
  for (const seq of dummySequences) {
    if (digits.includes(seq)) return true;
  }

  // Check repeating digits (e.g., all 9s, all 1s, etc.)
  const firstDigit = digits[0];
  let allRepeating = true;
  for (let i = 1; i < digits.length; i++) {
    if (digits[i] !== firstDigit) {
      allRepeating = false;
      break;
    }
  }
  if (allRepeating) return true;

  return false;
}

// CRM Database Client Initialization (defaults to unified single-project Supabase if CRM_* vars are omitted)
const crmSupabaseUrl = process.env.CRM_SUPABASE_URL || supabaseUrl;
const crmSupabaseServiceKey = process.env.CRM_SUPABASE_SERVICE_ROLE_KEY || supabaseServiceKey;
let crmSupabase = null;

if (crmSupabaseUrl && crmSupabaseServiceKey) {
  crmSupabase = createClient(crmSupabaseUrl, crmSupabaseServiceKey);
  console.log('[CRM Database] Client initialized successfully for cross-database assignments.');
} else {
  console.warn('[CRM Database] Warning: Missing CRM_SUPABASE_URL or CRM_SUPABASE_SERVICE_ROLE_KEY environment variables. Inbound employee routing fallback will not be active.');
}

// Helper to query CRM database and resolve the assigned employee for a given customer phone number
async function lookupCrmAssignedEmployee(customerPhone) {
  if (!crmSupabase || !customerPhone) return null;
  try {
    const cleanPhone = customerPhone.replace(/[^\d]/g, '');
    if (!cleanPhone) return null;
    const last10 = cleanPhone.slice(-10);
    
    console.log(`[CRM Lookup] Searching CRM database for customer phone matching last 10 digits: "${last10}"`);
    
    // 1. Find conversation
    const { data: conversation, error: convError } = await crmSupabase
      .from('conversations')
      .select('id, assigned_to')
      .ilike('phone_number', `%${last10}%`)
      .maybeSingle();
      
    if (convError || !conversation) {
      console.log(`[CRM Lookup] No conversation found in CRM database for "${last10}"`);
      return null;
    }
    
    if (!conversation.assigned_to) {
      console.log(`[CRM Lookup] Conversation found but not assigned to any employee.`);
      return null;
    }
    
    // 2. Fetch employee details
    const { data: employee, error: empError } = await crmSupabase
      .from('users')
      .select('name, phone')
      .eq('id', conversation.assigned_to)
      .maybeSingle();
      
    if (empError || !employee) {
      console.log(`[CRM Lookup] Failed to fetch employee details for user ID ${conversation.assigned_to}`);
      return null;
    }
    
    console.log(`[CRM Lookup] Found assigned employee: ${employee.name} (Phone: ${employee.phone})`);
    return {
      assigned_employee_name: employee.name || '',
      assigned_employee_phone: employee.phone || ''
    };
  } catch (err) {
    console.error('[CRM Lookup] Error searching CRM database:', err);
    return null;
  }
}

// Helper to query customer_subscriptions table for active plan verification
async function lookupCustomerSubscription(customerPhone) {
  if (!supabase || !customerPhone) return null;
  try {
    const cleanPhone = customerPhone.replace(/[^\d]/g, '');
    if (!cleanPhone || cleanPhone.length < 7) return null;
    const last10 = cleanPhone.slice(-10);
    
    console.log(`[Subscription Lookup] Searching customer_subscriptions for phone matching last 10 digits: "${last10}"`);
    
    const { data: record, error } = await supabase
      .from('customer_subscriptions')
      .select('*')
      .ilike('clean_phone', `%${last10}%`)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !record) {
      console.log(`[Subscription Lookup] No subscription record found for "${last10}"`);
      return null;
    }

    const isActive = (record.status || '').toLowerCase() === 'active';
    console.log(`[Subscription Lookup] Found customer: ${record.customer_name}, Plan: ${record.plan_name}, Status: ${record.status}`);
    
    return {
      subscription_found: true,
      customer_name: record.customer_name || 'Valued Customer',
      customer_email: record.customer_email || '',
      plan_name: record.plan_name || 'Standard Plan',
      subscription_status: record.status || 'unknown',
      is_plan_active: isActive,
      expiry_date: record.expiry_date ? new Date(record.expiry_date).toISOString().split('T')[0] : 'N/A',
      start_date: record.start_date ? new Date(record.start_date).toISOString().split('T')[0] : 'N/A'
    };
  } catch (err) {
    console.error('[Subscription Lookup] Exception searching subscriptions:', err);
    return null;
  }
}

// Helper to process system prompt templates for inbound vs outbound calls
function processSystemPrompt(systemPromptText, leadContext) {
  if (leadContext && Object.keys(leadContext).length > 0) {
    let processedPrompt = systemPromptText;
    for (const [key, value] of Object.entries(leadContext)) {
      const regex = new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, 'gi');
      processedPrompt = processedPrompt.replace(regex, value || '');
    }
    processedPrompt = processedPrompt.replace(/\{\{\s*lead_name\s*\}\}/gi, 'सर/मैम');
    processedPrompt = processedPrompt.replace(/\{\{\s*assigned_employee_name\s*\}\}/gi, 'हमारे सेल्स प्रतिनिधि');
    processedPrompt = processedPrompt.replace(/\{\{\s*machine_interest\s*\}\}/gi, 'मशीन');
    processedPrompt = processedPrompt.replace(/\{\{\s*budget\s*\}\}/gi, 'बजट');
    processedPrompt = processedPrompt.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, '');
    return processedPrompt;
  } else {
    let processedPrompt = systemPromptText;
    
    // Inbound call - replace language-specific parts with grammatically correct fallbacks
    processedPrompt = processedPrompt.replace(
      /मी तुमची call आत्ता \{\{\s*assigned_employee_name\s*\}\} कडे transfer करू का\?/g,
      "मी तुमची call आत्ता आमच्या सेल्स एक्सपर्ट कडे transfer करू का?"
    );
    processedPrompt = processedPrompt.replace(
      /transfer your call to \{\{\s*assigned_employee_name\s*\}\} from our sales team/gi,
      "transfer your call to a sales representative from our team"
    );
    
    processedPrompt = processedPrompt.replace(/\{\{\s*lead_name\s*\}\}/gi, 'सर/मैम');
    processedPrompt = processedPrompt.replace(/\{\{\s*assigned_employee_name\s*\}\}/gi, 'हमारे प्रतिनिधि');
    processedPrompt = processedPrompt.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, '');
    return processedPrompt;
  }
}

// Helper to add call debugging logs
function addCallDebugLog(callUuid, msg) {
  if (!callUuid) return;
  if (!callDebugLogs.has(callUuid)) {
    callDebugLogs.set(callUuid, []);
  }
  callDebugLogs.get(callUuid).push(`[${new Date().toISOString()}] ${msg}`);
}

// Programmatic call recording trigger via Vobiz API
async function startVobizRecording(callUuid, reqHost) {
  const authId = process.env.VOBIZ_AUTH_ID;
  const authToken = process.env.VOBIZ_AUTH_TOKEN;
  addCallDebugLog(callUuid, `startVobizRecording invoked. authId exists: ${!!authId}, authToken exists: ${!!authToken}`);
  if (!authId || !authToken || !callUuid) return;

  // Always use the dashboard endpoint — it correctly saves recording_url to Supabase
  // The old /api/vobiz/events on Railway was receiving callbacks but not persisting them
  const callbackUrl = 'https://voxaiagents.com/api/voice/vobiz/callback';

  const url = `https://api.vobiz.ai/api/v1/Account/${authId}/Call/${callUuid}/Record/`;
  addCallDebugLog(callUuid, `Requesting Vobiz API: POST ${url} with callback: ${callbackUrl}`);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-ID': authId,
        'X-Auth-Token': authToken
      },
      body: JSON.stringify({
        file_format: 'mp3',
        time_limit: 1800, // 30 minutes limit instead of the default 60s
        timeLimit: 1800,
        callback_url: callbackUrl,
        callbackUrl: callbackUrl,
        action: callbackUrl,
        callback_method: 'POST',
        callbackMethod: 'POST'
      })
    });
    const status = response.status;
    const txt = await response.text();
    addCallDebugLog(callUuid, `Vobiz API Response Status: ${status}, Body: ${txt}`);
  } catch (err) {
    addCallDebugLog(callUuid, `Vobiz API Error: ${err.message}`);
  }
}

// Vobiz Outbound dialer integration
async function initiateVobizCall(contact, agentId) {
  const authId = process.env.VOBIZ_AUTH_ID;
  const authToken = process.env.VOBIZ_AUTH_TOKEN;
  let callerId = process.env.VOBIZ_CALLER_ID;
  let resolvedOrgId = null;

  // Fetch agent configuration and organization ID
  if (supabase && agentId && agentId !== 'default' && agentId !== 'new') {
    try {
      const { data, error } = await supabase
        .from('agents')
        .select('telephone_number, organization_id')
        .eq('id', agentId)
        .maybeSingle();
        
      if (data) {
        if (data.telephone_number) {
          callerId = data.telephone_number;
          console.log(`[Vobiz] Using agent-specific caller ID: ${callerId} for agent ${agentId}`);
        }
        resolvedOrgId = data.organization_id;
      }
    } catch (dbErr) {
      console.error('[Vobiz] Error fetching agent config from Supabase:', dbErr);
    }
  }

  // Verify wallet balance if organization is resolved
  if (supabase && resolvedOrgId) {
    try {
      const { data: orgData } = await supabase
        .from('voice_organizations')
        .select('wallet_balance')
        .eq('id', resolvedOrgId)
        .maybeSingle();

      if (orgData && orgData.wallet_balance !== undefined && orgData.wallet_balance !== null) {
        const balance = Number(orgData.wallet_balance) || 0;
        if (balance <= 0) {
          console.warn(`[Vobiz Call Blocked] Insufficient wallet balance (₹${balance}) for Org ${resolvedOrgId}`);
          throw new Error('Insufficient wallet balance');
        }
      }
    } catch (balanceErr) {
      console.error('[Vobiz Call Check] Wallet verification error:', balanceErr.message);
      if (balanceErr.message === 'Insufficient wallet balance') {
        throw balanceErr;
      }
    }
  }

  if (!authId || !authToken || !callerId) {
    console.log(`[Vobiz] Missing credentials (VOBIZ_AUTH_ID, VOBIZ_AUTH_TOKEN, or callerId). Simulating call to ${contact.phone_number}`);
    return { simulated: true };
  }

  const vobizUrl = `https://api.vobiz.ai/api/v1/Account/${authId}/Call/`;

  let targetPhone = contact.phone_number || "";
  let targetName = contact.name || "";

  // Auto-recovery swap: if phone number is not valid (no digits) but name has digits, swap them
  const phoneDigits = targetPhone.replace(/[^\d]/g, "");
  const nameDigits = targetName.replace(/[^\d]/g, "");
  if (phoneDigits.length < 7 && nameDigits.length >= 7) {
    console.log(`[Vobiz] Auto-recovery: Swapping fields for contact ${contact.id || 'direct'}. (Phone was: "${targetPhone}", Name was: "${targetName}")`);
    targetPhone = contact.name;
    targetName = contact.phone_number;
  }

  // Clean phone numbers: remove spaces, dashes, parentheses, keep digits and leading '+'
  const cleanedTo = targetPhone.replace(/[^\d+]/g, '');
  const cleanedFrom = callerId.replace(/[^\d+]/g, '');

  const host = process.env.PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://voice-aura-production.up.railway.app';
  const answerUrl = `${host}/api/vobiz/outbound-answer/${agentId}/${encodeURIComponent(cleanedTo)}${contact.id ? `/${contact.id}` : ''}`;

  console.log(`[Vobiz] Placing outbound call: from=${cleanedFrom}, to=${cleanedTo} (Contact Name: ${targetName})`);

  const response = await fetch(vobizUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Auth-ID': authId,
      'X-Auth-Token': authToken
    },
    body: JSON.stringify({
      from: cleanedFrom,
      to: cleanedTo,
      answer_url: answerUrl,
      answer_method: 'POST',
      hangup_url: `${host}/api/vobiz/events?contactId=${contact.id || 'direct'}&agentId=${agentId}`,
      hangup_method: 'POST'
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Vobiz API returned ${response.status}: ${errText}`);
  }

  const data = await response.json();
  return { simulated: false, callSid: data.call_sid || data.id || data.CallUUID || data.call_uuid || data.request_uuid || data.RequestUUID };
}

// Plivo Basic Auth helper
function getPlivoAuthHeader(authId, authToken) {
  return 'Basic ' + Buffer.from(`${authId}:${authToken}`).toString('base64');
}

// Programmatic call recording trigger via Plivo API
async function startPlivoRecording(callUuid, reqHost) {
  const authId = process.env.PLIVO_AUTH_ID;
  const authToken = process.env.PLIVO_AUTH_TOKEN;
  addCallDebugLog(callUuid, `startPlivoRecording invoked. authId exists: ${!!authId}, authToken exists: ${!!authToken}`);
  if (!authId || !authToken || !callUuid) return;

  const host = reqHost || process.env.PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://voice-aura-production.up.railway.app';
  const baseHost = host.startsWith('http') ? host : `https://${host}`;
  const callbackUrl = `${baseHost}/api/plivo/events?action=record`;
  const url = `https://api.plivo.com/v1/Account/${authId}/Call/${callUuid}/Record/`;
  addCallDebugLog(callUuid, `Requesting Plivo API: POST ${url} with callback: ${callbackUrl}`);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': getPlivoAuthHeader(authId, authToken)
      },
      body: JSON.stringify({
        file_format: 'mp3',
        time_limit: 1800,
        callback_url: callbackUrl,
        callback_method: 'POST'
      })
    });
    const status = response.status;
    const txt = await response.text();
    addCallDebugLog(callUuid, `Plivo Record API Status: ${status}, Body: ${txt}`);
  } catch (err) {
    addCallDebugLog(callUuid, `Plivo Record API Error: ${err.message}`);
  }
}

// Plivo Outbound dialer integration
async function initiatePlivoCall(contact, agentId) {
  const authId = process.env.PLIVO_AUTH_ID;
  const authToken = process.env.PLIVO_AUTH_TOKEN;
  let callerId = process.env.PLIVO_CALLER_ID || process.env.VOBIZ_CALLER_ID;
  let resolvedOrgId = null;

  if (supabase && agentId && agentId !== 'default' && agentId !== 'new') {
    try {
      const { data } = await supabase
        .from('agents')
        .select('telephone_number, organization_id')
        .eq('id', agentId)
        .maybeSingle();

      if (data) {
        if (data.telephone_number) {
          callerId = data.telephone_number;
          console.log(`[Plivo] Using agent-specific caller ID: ${callerId} for agent ${agentId}`);
        }
        resolvedOrgId = data.organization_id;
      }
    } catch (dbErr) {
      console.error('[Plivo] Error fetching agent config from Supabase:', dbErr);
    }
  }

  if (supabase && resolvedOrgId) {
    try {
      const { data: orgData } = await supabase
        .from('voice_organizations')
        .select('wallet_balance')
        .eq('id', resolvedOrgId)
        .maybeSingle();

      if (orgData && orgData.wallet_balance !== undefined && orgData.wallet_balance !== null) {
        const balance = Number(orgData.wallet_balance) || 0;
        if (balance <= 0) {
          console.warn(`[Plivo Call Blocked] Insufficient wallet balance (₹${balance}) for Org ${resolvedOrgId}`);
          throw new Error('Insufficient wallet balance');
        }
      }
    } catch (balanceErr) {
      console.error('[Plivo Call Check] Wallet verification error:', balanceErr.message);
      if (balanceErr.message === 'Insufficient wallet balance') {
        throw balanceErr;
      }
    }
  }

  if (!authId || !authToken || !callerId) {
    console.log(`[Plivo] Missing credentials (PLIVO_AUTH_ID, PLIVO_AUTH_TOKEN, or callerId). Simulating call to ${contact.phone_number}`);
    return { simulated: true };
  }

  const plivoUrl = `https://api.plivo.com/v1/Account/${authId}/Call/`;

  let targetPhone = contact.phone_number || '';
  let targetName = contact.name || '';

  const phoneDigits = targetPhone.replace(/[^\d]/g, '');
  const nameDigits = targetName.replace(/[^\d]/g, '');
  if (phoneDigits.length < 7 && nameDigits.length >= 7) {
    console.log(`[Plivo] Auto-recovery: Swapping fields for contact ${contact.id || 'direct'}.`);
    targetPhone = contact.name;
    targetName = contact.phone_number;
  }

  const cleanedTo = targetPhone.replace(/[^\d+]/g, '');
  const cleanedFrom = callerId.replace(/[^\d+]/g, '');

  const host = process.env.PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://voice-aura-production.up.railway.app';
  const answerUrl = `${host}/api/plivo/outbound-answer/${agentId}/${encodeURIComponent(cleanedTo)}${contact.id ? `/${contact.id}` : ''}`;

  console.log(`[Plivo] Placing outbound call: from=${cleanedFrom}, to=${cleanedTo} (Contact Name: ${targetName})`);

  const response = await fetch(plivoUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': getPlivoAuthHeader(authId, authToken)
    },
    body: JSON.stringify({
      from: cleanedFrom,
      to: cleanedTo,
      answer_url: answerUrl,
      answer_method: 'POST',
      hangup_url: `${host}/api/plivo/events?contactId=${contact.id || 'direct'}&agentId=${agentId}`,
      hangup_method: 'POST'
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Plivo API returned ${response.status}: ${errText}`);
  }

  const data = await response.json();
  return { simulated: false, callSid: data.request_uuid || data.RequestUUID || data.call_uuid || data.CallUUID };
}

// Provider-agnostic outbound call dispatcher (prefers Plivo when configured)
async function initiateOutboundCall(contact, agentId) {
  const provider = (process.env.TELEPHONY_PROVIDER || '').toLowerCase();
  if (provider === 'vobiz') {
    return initiateVobizCall(contact, agentId);
  }
  if (provider === 'plivo' || (process.env.PLIVO_AUTH_ID && process.env.PLIVO_AUTH_TOKEN)) {
    return initiatePlivoCall(contact, agentId);
  }
  return initiateVobizCall(contact, agentId);
}

// Campaign Background Queue Processor
async function runCampaignQueue(campaignId) {
  if (activeCampaigns.has(campaignId)) {
    console.log(`[Campaign] Loop already running for campaign ${campaignId}`);
    return;
  }
  
  activeCampaigns.set(campaignId, true);
  console.log(`[Campaign] Started queue loop for campaign ${campaignId}`);

  try {
    while (activeCampaigns.get(campaignId) === true) {
      const { data: campaign, error: campErr } = await supabase
        .from('voice_campaigns')
        .select('*')
        .eq('id', campaignId)
        .single();

      if (campErr || !campaign || campaign.status !== 'running') {
        console.log(`[Campaign] Campaign ${campaignId} status is ${campaign?.status || 'not found'}. Stopping loop.`);
        break;
      }

      const { data: contact, error: contactErr } = await supabase
        .from('campaign_contacts')
        .select('*')
        .eq('campaign_id', campaignId)
        .eq('status', 'pending')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (contactErr) {
        console.error('[Campaign] Error fetching next contact:', contactErr);
        await new Promise(resolve => setTimeout(resolve, 5000));
        continue;
      }

      if (!contact) {
        console.log(`[Campaign] No more pending contacts for campaign ${campaignId}. Marking completed.`);
        await supabase
          .from('voice_campaigns')
          .update({ status: 'completed' })
          .eq('id', campaignId);
        break;
      }

      console.log(`[Campaign] Dialing contact: ${contact.name} (${contact.phone_number})`);

      await supabase
        .from('campaign_contacts')
        .update({ status: 'dialing' })
        .eq('id', contact.id);

      try {
        const result = await initiateOutboundCall(contact, campaign.agent_id);

        if (result.simulated) {
          console.log(`[Campaign] Simulated dial started for ${contact.name}. Waiting for answer/simulation.`);
          let answered = false;
          
          for (let i = 0; i < 10; i++) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (activeCampaigns.get(campaignId) !== true) break;

            const { data: updatedContact } = await supabase
              .from('campaign_contacts')
              .select('status')
              .eq('id', contact.id)
              .single();

            if (updatedContact && (updatedContact.status === 'answered' || updatedContact.status === 'completed')) {
              answered = true;
              break;
            }
          }

          if (answered) {
            console.log(`[Campaign] Simulated call answered/active. Waiting for completion...`);
            while (activeCampaigns.get(campaignId) === true) {
              const { data: updatedContact } = await supabase
                .from('campaign_contacts')
                .select('status')
                .eq('id', contact.id)
                .single();

              if (updatedContact && updatedContact.status === 'completed') {
                break;
              }
              await new Promise(resolve => setTimeout(resolve, 1000));
            }
          } else {
            console.log(`[Campaign] No interactive connection. Auto-simulating completed call.`);
            const mockDuration = Math.floor(Math.random() * 20) + 10;
            
            await supabase
              .from('campaign_contacts')
              .update({
                status: 'completed',
                duration_seconds: mockDuration,
                call_sid: 'mock-call-sid-' + Math.random().toString(36).substring(7)
              })
              .eq('id', contact.id);

            // Fetch current wallet balance
            let currentWalletBalance = 0;
            const { data: orgData, error: orgErr } = await supabase
              .from('voice_organizations')
              .select('wallet_balance')
              .eq('id', campaign.organization_id)
              .maybeSingle();
            
            if (!orgErr && orgData) {
              currentWalletBalance = Number(orgData.wallet_balance) || 0;
            } else if (orgErr) {
              console.error('[Supabase Campaign Mock] Error fetching wallet balance:', orgErr.message);
            }

            const RATE_PER_MINUTE = 3.5; // ₹3.5/min
            const RATE_PER_SECOND = RATE_PER_MINUTE / 60;
            const calculatedCost = mockDuration * RATE_PER_SECOND;
            const finalCost = Number(calculatedCost.toFixed(4));

            // Deduct balance
            const newBalance = Number((currentWalletBalance - finalCost).toFixed(4));

            // Update wallet balance in organizations table
            const { error: balanceUpdateErr } = await supabase
              .from('voice_organizations')
              .update({ wallet_balance: newBalance })
              .eq('id', campaign.organization_id);

            if (balanceUpdateErr) {
              console.error('[Supabase Campaign Mock] Error updating wallet balance:', balanceUpdateErr.message);
            } else {
              console.log(`[Supabase Campaign Mock] Deducted ₹${finalCost} from Org ${campaign.organization_id}. Old Balance: ₹${currentWalletBalance}, New Balance: ₹${newBalance}`);
            }

            await supabase
              .from('call_logs')
              .insert({
                organization_id: campaign.organization_id,
                agent_id: campaign.agent_id,
                from_phone_number: 'Campaign Auto-Dialer (Mock)',
                to_phone_number: `${contact.name} (${contact.phone_number})`,
                duration_seconds: mockDuration,
                status: 'completed',
                transcript: `[AGENT]: Hello ${contact.name}! I am calling to follow up on your request. How are you today?\n[USER]: Hi, I am doing well, thank you for calling.\n[AGENT]: Great to hear! Let me know if you need any assistance. Have a nice day!`,
                cost: finalCost
              });
          }
        } else {
          await supabase
            .from('campaign_contacts')
            .update({ call_sid: result.callSid })
            .eq('id', contact.id);

          console.log(`[Campaign] Real call initiated. SID: ${result.callSid}. Waiting for completion.`);
          let callActive = true;
          while (callActive && activeCampaigns.get(campaignId) === true) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            const { data: updatedContact } = await supabase
              .from('campaign_contacts')
              .select('status')
              .eq('id', contact.id)
              .single();

            if (updatedContact && ['completed', 'failed', 'busy', 'no-answer'].includes(updatedContact.status)) {
              callActive = false;
            }
          }
        }
      } catch (dialErr) {
        console.error(`[Campaign] Failed to dial ${contact.name}:`, dialErr);
        await supabase
          .from('campaign_contacts')
          .update({ status: 'failed' })
          .eq('id', contact.id);
      }

      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  } catch (err) {
    console.error(`[Campaign] Error in campaign queue loop for ${campaignId}:`, err);
  } finally {
    activeCampaigns.delete(campaignId);
    console.log(`[Campaign] Finished queue loop for campaign ${campaignId}`);
  }
}

// Webhook request tracker for debugging
const globalWebhookTracker = [];

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use((req, res, next) => {
  if (req.path.startsWith('/api/vobiz/') || req.path.startsWith('/api/plivo/')) {
    globalWebhookTracker.push({
      timestamp: new Date().toISOString(),
      path: req.path,
      method: req.method,
      query: req.query,
      body: req.body,
      headers: {
        'host': req.headers.host,
        'content-type': req.headers['content-type']
      }
    });
    if (globalWebhookTracker.length > 100) {
      globalWebhookTracker.shift();
    }
  }
  next();
});

// Endpoint to view tracked webhooks
app.get('/api/debug/webhooks', (req, res) => {
  res.json(globalWebhookTracker);
});

// Proxy endpoint to stream Vobiz recordings with proper authorization headers
app.all('/api/recordings/proxy', async (req, res) => {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, X-Requested-With');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');

  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }

  const targetUrl = req.query.url;
  if (!targetUrl) {
    return res.status(400).send('Missing url parameter');
  }

  // Security: only allow proxying URLs from *.vobiz.ai domains
  try {
    const parsedUrl = new URL(targetUrl);
    if (!parsedUrl.hostname.endsWith('vobiz.ai')) {
      return res.status(403).send('Forbidden target host');
    }
  } catch (err) {
    return res.status(400).send('Invalid url parameter');
  }

  let authId = process.env.VOBIZ_AUTH_ID;
  let authToken = process.env.VOBIZ_AUTH_TOKEN;

  // Resolve organization-specific credentials dynamically from database
  if (supabase) {
    try {
      const { data: callLog } = await supabase
        .from('call_logs')
        .select('organization_id')
        .eq('recording_url', targetUrl)
        .limit(1)
        .maybeSingle();

      if (callLog && callLog.organization_id) {
        const { data: org } = await supabase
          .from('voice_organizations')
          .select('vobiz_auth_id, vobiz_auth_token')
          .eq('id', callLog.organization_id)
          .limit(1)
          .maybeSingle();

        if (org && org.vobiz_auth_id && org.vobiz_auth_token) {
          console.log(`[Recording Proxy] Resolved credentials for Org ${callLog.organization_id} from database`);
          authId = org.vobiz_auth_id;
          authToken = org.vobiz_auth_token;
        }
      }
    } catch (dbErr) {
      console.error('[Recording Proxy] Database lookup error:', dbErr.message);
    }
  }

  if (!authId || !authToken) {
    return res.status(500).send('Missing Vobiz configuration on server');
  }

  try {
    console.log(`[Recording Proxy] Fetching audio from: ${targetUrl}, Range requested: ${req.headers.range || 'none'}`);
    const fetchHeaders = {
      'X-Auth-ID': authId,
      'X-Auth-Token': authToken
    };
    
    // Forward Range header from client to support HTML5 seekers (critical for Safari/Chrome compatibility)
    if (req.headers.range) {
      fetchHeaders['Range'] = req.headers.range;
    }

    const response = await fetch(targetUrl, {
      headers: fetchHeaders
    });

    if (!response.ok && response.status !== 206) {
      const errText = await response.text();
      console.error(`[Recording Proxy] Error fetching audio from Vobiz: ${response.status} - ${errText}`);
      return res.status(response.status).send(`Error from Vobiz: ${errText}`);
    }

    // Set matching status code (e.g. 200 OK or 206 Partial Content)
    res.status(response.status);

    // Forward content headers
    res.setHeader('Content-Type', response.headers.get('content-type') || 'audio/mpeg');
    
    const contentLength = response.headers.get('content-length');
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }
    
    const contentRange = response.headers.get('content-range');
    if (contentRange) {
      res.setHeader('Content-Range', contentRange);
    }
    
    const acceptRanges = response.headers.get('accept-ranges');
    if (acceptRanges) {
      res.setHeader('Accept-Ranges', acceptRanges);
    }

    // Pipe stream to express response
    const body = response.body;
    if (body) {
      if (typeof body.pipe === 'function') {
        body.pipe(res);
      } else {
        const { Readable } = require('stream');
        Readable.fromWeb(body).pipe(res);
      }
    } else {
      res.status(500).send('No body returned from Vobiz');
    }
  } catch (err) {
    console.error(`[Recording Proxy] Request failed:`, err.message);
    res.status(500).send(`Internal error: ${err.message}`);
  }
});

// TwiML Route for Twilio inbound calls
app.post('/api/twilio/incoming', async (req, res) => {
  const agentId = req.query.agentId || 'default';
  console.log(`[Twilio] Incoming call received, routing to agent: ${agentId}`);
  
  const host = req.headers.host;
  const protocol = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';
  
  res.type('text/xml');
  res.send(`<?xml version="1.5" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="${protocol}://${host}/media-stream?agentId=${agentId}" />
  </Connect>
  <Hangup />
</Response>`);
});

// VoiceXML Route for Vobiz inbound calls
app.post('/api/vobiz/incoming', async (req, res) => {
  const agentId = req.query.agentId || 'default';
  const callUuid = req.body.CallUUID || req.body.call_uuid || req.body.CallSid || req.body.call_sid || req.query.CallUUID || req.query.call_uuid || '';
  // Vobiz sends caller ID under various field names — try all of them
  const fromNumber = req.body.From || req.body.from || req.body.CallerID || req.body.caller_id || 
    req.body.Caller || req.body.caller || req.body.CallerNumber || req.body.caller_number ||
    req.body.OriginatorCallerID || req.body.originator_caller_id || req.body.ANI || req.body.ani ||
    req.body.CallerId || req.body.callerid || req.body.cli || req.body.CLI ||
    req.query.From || req.query.from || req.query.CallerID || req.query.caller_id || 
    req.query.Caller || req.query.caller || req.query.ANI || req.query.ani || '';
  console.log(`[Vobiz] Incoming call received, routing to agent: ${agentId}, CallUUID: ${callUuid}, From: ${fromNumber || '(no phone captured)'}`);
  console.log(`[Vobiz] Incoming webhook body fields:`, JSON.stringify(req.body));

  // Verify wallet balance
  let hasBalance = true;
  let balance = 0;
  if (supabase && agentId && agentId !== 'default' && agentId !== 'new') {
    try {
      const { data: agent } = await supabase
        .from('agents')
        .select('organization_id')
        .eq('id', agentId)
        .maybeSingle();

      if (agent && agent.organization_id) {
        const { data: org } = await supabase
          .from('voice_organizations')
          .select('wallet_balance')
          .eq('id', agent.organization_id)
          .maybeSingle();

        if (org && org.wallet_balance !== undefined && org.wallet_balance !== null) {
          balance = Number(org.wallet_balance) || 0;
          if (balance <= 0) {
            hasBalance = false;
          }
        }
      }
    } catch (err) {
      console.error('[Vobiz Inbound Balance Check] Error:', err);
    }
  }

  if (!hasBalance) {
    console.log(`[Vobiz Inbound] Blocking inbound call for agent ${agentId}. Insufficient balance: ₹${balance}`);
    res.type('text/xml');
    res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak voice="WOMAN" language="en-US">Sorry, the account has insufficient balance to complete this call. Please recharge your wallet.</Speak>
  <Hangup />
</Response>`);
    return;
  }
  
  const host = req.headers.host;
  const protocol = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';

  if (callUuid) {
    startVobizRecording(callUuid, host);
  }

  res.type('text/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-l16;rate=8000">${protocol}://${host}/vobiz-stream/${agentId}?callUuid=${callUuid}&amp;customerPhone=${encodeURIComponent(fromNumber)}</Stream>
  <Hangup />
</Response>`);
});

// ===================================================================
// PLIVO TELEPHONY WEBHOOKS (Inbound, Outbound Answer, Transfer, Events)
// ===================================================================

// Plivo Inbound Answer XML
app.post(['/api/plivo/incoming', '/api/plivo/incoming/:agentId'], async (req, res) => {
  const agentId = req.params.agentId || req.query.agentId || 'default';
  const callUuid = req.body.CallUUID || req.body.call_uuid || req.query.CallUUID || '';
  const fromNumber = req.body.From || req.body.from || req.query.From || '';
  console.log(`[Plivo] Incoming call received, agentId=${agentId}, CallUUID=${callUuid}, From=${fromNumber || '(unknown)'}`);

  let hasBalance = true;
  let balance = 0;
  if (supabase && agentId && agentId !== 'default' && agentId !== 'new') {
    try {
      const { data: agent } = await supabase
        .from('agents')
        .select('organization_id')
        .eq('id', agentId)
        .maybeSingle();

      if (agent && agent.organization_id) {
        const { data: org } = await supabase
          .from('voice_organizations')
          .select('wallet_balance')
          .eq('id', agent.organization_id)
          .maybeSingle();

        if (org && org.wallet_balance !== undefined && org.wallet_balance !== null) {
          balance = Number(org.wallet_balance) || 0;
          if (balance <= 0) hasBalance = false;
        }
      }
    } catch (err) {
      console.error('[Plivo Inbound Balance Check] Error:', err);
    }
  }

  if (!hasBalance) {
    console.log(`[Plivo Inbound] Blocking call for agent ${agentId}. Insufficient balance: ₹${balance}`);
    res.type('text/xml');
    return res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak voice="WOMAN" language="en-US">Sorry, the account has insufficient balance to complete this call. Please recharge your wallet.</Speak>
  <Hangup />
</Response>`);
  }

  const host = req.headers.host;
  const wsProtocol = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';
  const httpProtocol = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const recordCallbackUrl = `${httpProtocol}://${host}/api/plivo/events?action=record`;

  res.type('text/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <PreAnswer>
    <Wait length="1" />
  </PreAnswer>
  <Record action="${recordCallbackUrl}" method="POST" recordSession="true" redirect="false" fileFormat="mp3" maxLength="1800" />
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">${wsProtocol}://${host}/plivo-stream/${agentId}?callUuid=${callUuid}&amp;customerPhone=${encodeURIComponent(fromNumber)}</Stream>
</Response>`);
});

// Plivo Outbound Answer XML
app.post([
  '/api/plivo/outbound-answer',
  '/api/plivo/outbound-answer/:agentId/:customerPhone',
  '/api/plivo/outbound-answer/:agentId/:customerPhone/:contactId'
], async (req, res) => {
  const agentId = req.params.agentId || req.query.agentId || '';
  const contactId = req.params.contactId || req.query.contactId || '';

  let hasBalance = true;
  let balance = 0;
  if (supabase && agentId && agentId !== 'default' && agentId !== 'new') {
    try {
      const { data: agent } = await supabase
        .from('agents')
        .select('organization_id')
        .eq('id', agentId)
        .maybeSingle();

      if (agent && agent.organization_id) {
        const { data: org } = await supabase
          .from('voice_organizations')
          .select('wallet_balance')
          .eq('id', agent.organization_id)
          .maybeSingle();

        if (org && org.wallet_balance !== undefined && org.wallet_balance !== null) {
          balance = Number(org.wallet_balance) || 0;
          if (balance <= 0) hasBalance = false;
        }
      }
    } catch (err) {
      console.error('[Plivo Outbound Answer Balance Check] Error:', err);
    }
  }

  if (!hasBalance) {
    console.log(`[Plivo Outbound Answer] Blocking call bridge for agent ${agentId}. Insufficient balance: ₹${balance}`);
    res.type('text/xml');
    return res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak voice="WOMAN" language="en-US">Sorry, the account has insufficient balance to complete this call. Please recharge your wallet.</Speak>
  <Hangup />
</Response>`);
  }

  let customerPhone = req.params.customerPhone || req.query.customerPhone || req.body.To || req.body.to || '';
  if (!customerPhone) {
    customerPhone = req.body.From || req.body.from || '';
  }

  const callUuid = req.body.CallUUID || req.body.call_uuid || req.query.CallUUID || '';
  console.log(`[Plivo Webhook] Outbound call answered: contactId=${contactId}, agentId=${agentId}, CallUUID=${callUuid}, Customer=${customerPhone || 'N/A'}`);

  if (supabase && contactId && contactId !== 'direct') {
    try {
      await supabase
        .from('campaign_contacts')
        .update({ status: 'answered', call_sid: callUuid })
        .eq('id', contactId);
    } catch (err) {
      console.error('[Plivo Webhook] Error updating status:', err);
    }
  }

  const host = req.headers.host;
  const wsProtocol = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';
  const httpProtocol = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const recordCallbackUrl = `${httpProtocol}://${host}/api/plivo/events?action=record`;

  let contextData = activeCallContexts.get(callUuid);
  if (!contextData && customerPhone) {
    const cleanPhone = customerPhone.replace(/[^\d]/g, '');
    if (cleanPhone) {
      const phoneKey = cleanPhone.slice(-10);
      contextData = activeCallContextsByPhone.get(phoneKey);
      if (contextData) {
        activeCallContexts.set(callUuid, contextData);
      }
    }
  }

  let streamUrl = `${wsProtocol}://${host}/plivo-stream/${agentId}/${contactId || 'direct'}?callUuid=${callUuid}&amp;customerPhone=${encodeURIComponent(customerPhone || '')}`;
  if (contextData) {
    streamUrl += `&amp;context=${encodeURIComponent(JSON.stringify(contextData))}`;
  }

  res.type('text/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Record action="${recordCallbackUrl}" method="POST" recordSession="true" redirect="false" fileFormat="mp3" maxLength="1800" />
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">${streamUrl}</Stream>
  <Hangup />
</Response>`);
});

// Plivo Transfer Callback XML
app.post('/api/plivo/transfer-callback', async (req, res) => {
  const targetNumber = req.query.targetNumber || process.env.DEFAULT_HANDOVER_NUMBER || '';
  const callerId = req.query.callerId || process.env.PLIVO_CALLER_ID || '';
  const host = req.headers.host;
  const protocol = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const actionUrl = `${protocol}://${host}/api/plivo/events?action=dial-ended`;

  console.log(`[Plivo Transfer Webhook] Transferring call to: ${targetNumber}, callerId: ${callerId}`);

  res.type('text/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak language="hi-IN">कृपया प्रतीक्षा करें, आपकी कॉल जोड़ी जा रही है।</Speak>
  <Dial action="${actionUrl}" callerId="${callerId}" timeout="20">
    <Number>${targetNumber}</Number>
  </Dial>
</Response>`);
});

// Plivo Events Webhook (Hangup, Recording, Dial-Ended)
app.all('/api/plivo/events', async (req, res) => {
  const params = { ...req.query, ...req.body };
  const callUuid = params.CallUUID || params.call_uuid || params.DialALegUUID || '';
  const contactId = params.contactId || '';
  const recordingUrl =
    params.RecordUrl ||
    params.RecordURL ||
    params.RecordingUrl ||
    params.RecordingURL ||
    params.recording_url ||
    params.record_url ||
    '';
  const duration = Number(params.Duration || params.BillDuration || params.DialHangupDuration || params.DialBLegDuration || params.DialDuration || 0);
  const dialDuration = Number(params.DialBLegDuration || params.DialCallDuration || params.DialHangupDuration || params.DialDuration || 0);
  const isDialEnded = params.action === 'dial-ended';
  const hangupCause = params.DialStatus || params.DialHangupCause || params.HangupCauseName || params.HangupCause || params.CallStatus || '';

  console.log(`[Plivo Event] action=${params.action || ''}, CallUUID=${callUuid}, contactId=${contactId}, duration=${duration}, dialDuration=${dialDuration}, cause=${hangupCause}, recordingUrl=${recordingUrl || 'none'}`);

  if (recordingUrl && callUuid) {
    pendingCallRecordings.set(callUuid, recordingUrl);
  }

  if (supabase && callUuid) {
    try {
      const { data: callLog } = await supabase
        .from('call_logs')
        .select('id, duration_seconds, recording_url, lead_details')
        .eq('call_sid', callUuid)
        .maybeSingle();

      if (callLog) {
        const updatePayload = {};
        const prevDetails = (callLog.lead_details && typeof callLog.lead_details === 'object') ? callLog.lead_details : {};
        const prevAi = Number(prevDetails.ai_duration_seconds || callLog.duration_seconds || 0);
        const prevHuman = Number(prevDetails.human_duration_seconds || 0);

        if (isDialEnded) {
          const humanLeg = dialDuration > 0 ? dialDuration : duration;
          const nextHuman = Math.max(prevHuman, humanLeg);
          const combined = prevAi + nextHuman;
          updatePayload.lead_details = {
            ...prevDetails,
            ai_duration_seconds: prevAi,
            human_duration_seconds: nextHuman,
            raw_total_duration_seconds: combined,
            human_transfer_attempted: true
          };
          if (combined > (callLog.duration_seconds || 0)) {
            updatePayload.duration_seconds = combined;
          }
        } else if (duration > 0) {
          const nextTotal = Math.max(duration, prevAi + prevHuman);
          if (prevHuman === 0 && duration > prevAi) {
            updatePayload.lead_details = {
              ...prevDetails,
              ai_duration_seconds: duration,
              human_duration_seconds: 0,
              raw_total_duration_seconds: duration
            };
          }
          if (nextTotal > (callLog.duration_seconds || 0)) {
            updatePayload.duration_seconds = nextTotal;
          }
        }
        if (recordingUrl && !callLog.recording_url) {
          updatePayload.recording_url = recordingUrl;
        }
        if (Object.keys(updatePayload).length > 0) {
          await supabase.from('call_logs').update(updatePayload).eq('id', callLog.id);
        }
      }
    } catch (err) {
      console.error('[Plivo Event] Error updating call_logs:', err.message);
    }
  }

  if (params.action === 'dial-ended') {
    const dialStatus = String(params.DialStatus || params.CallStatus || '').toLowerCase();
    const wasAnswered = dialStatus === 'completed' || dialStatus === 'answered';
    if (!wasAnswered) {
      console.log(`[Plivo Transfer Fallback] Transfer unanswered (status=${dialStatus || 'unknown'}) for ${callUuid}; flagging callback.`);
      if (supabase && callUuid) {
        try {
          const { data: cl } = await supabase
            .from('call_logs')
            .select('id, organization_id, from_phone_number, lead_details')
            .eq('call_sid', callUuid)
            .maybeSingle();
          if (cl) {
            const nextDetails = {
              ...(cl.lead_details || {}),
              human_callback_promised: true,
              callback_resolved: false,
              callback_reason: `Transfer unanswered (${dialStatus || 'no-answer'})`
            };
            await supabase.from('call_logs').update({ lead_details: nextDetails }).eq('id', cl.id);

            const cleanNum = String(cl.from_phone_number || '').replace(/\D/g, '').slice(-10);
            if (cleanNum.length >= 7) {
              const { data: leadRow } = await supabase
                .from('leads')
                .select('id, metadata')
                .eq('org_id', cl.organization_id)
                .ilike('phone_number', `%${cleanNum}`)
                .limit(1)
                .maybeSingle();
              if (leadRow) {
                const m = typeof leadRow.metadata === 'object' && leadRow.metadata ? leadRow.metadata : {};
                await supabase.from('leads').update({
                  metadata: {
                    ...m,
                    human_callback_promised: true,
                    callback_resolved: false,
                    callback_reason: nextDetails.callback_reason
                  }
                }).eq('id', leadRow.id);
              }
            }
          }
        } catch (cbErr) {
          console.error('[Plivo Transfer Fallback] Error flagging callback:', cbErr.message);
        }
      }
      res.type('text/xml');
      return res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak language="hi-IN">माफ़ कीजिए, अभी हमारे प्रतिनिधि कॉल नहीं उठा पा रहे हैं। हमारी टीम आपको जल्द ही वापस कॉल करेगी। धन्यवाद।</Speak>
  <Hangup />
</Response>`);
    }
    res.type('text/xml');
    return res.send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup /></Response>');
  }

  res.status(200).send('OK');
});

// Basic Health Check Route
app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date() });
});

// Debug SMTP Email Configuration
app.get('/api/test-email', async (req, res) => {
  const rawHost = (process.env.SMTP_HOST || '').trim().replace(/^["']|["']$/g, '');
  const rawUser = (process.env.SMTP_USER || '').trim().replace(/^["']|["']$/g, '');
  const rawPass = (process.env.SMTP_PASS || '').trim().replace(/^["']|["']$/g, '');
  const rawPort = (process.env.SMTP_PORT || '').trim().replace(/^["']|["']$/g, '');

  if (!rawHost || !rawUser || !rawPass) {
    return res.json({ error: 'SMTP environment variables are not fully configured.' });
  }

  const testConfigs = [
    {
      name: 'Current Settings',
      host: rawHost,
      port: Number(rawPort || 465),
      secure: Number(rawPort || 465) === 465,
      auth: { user: rawUser, pass: rawPass }
    },
    {
      name: 'Current Settings with TLS rejectUnauthorized false',
      host: rawHost,
      port: Number(rawPort || 465),
      secure: Number(rawPort || 465) === 465,
      auth: { user: rawUser, pass: rawPass },
      tls: { rejectUnauthorized: false }
    },
    {
      name: 'Force Port 587 TLS',
      host: rawHost,
      port: 587,
      secure: false,
      auth: { user: rawUser, pass: rawPass },
      tls: { rejectUnauthorized: false }
    },
    {
      name: 'Force Port 465 SSL',
      host: rawHost,
      port: 465,
      secure: true,
      auth: { user: rawUser, pass: rawPass },
      tls: { rejectUnauthorized: false }
    }
  ];

  const results = [];

  for (const config of testConfigs) {
    try {
      console.log(`[SMTP Test] Testing config: ${config.name}...`);
      const transporter = nodemailer.createTransport(config);
      
      // Verify connection
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Verification Timeout (10s)')), 10000);
        transporter.verify((err) => {
          clearTimeout(timeout);
          if (err) reject(err);
          else resolve();
        });
      });

      // Send test email
      const info = await transporter.sendMail({
        from: process.env.SMTP_FROM_EMAIL || `"VoxAura Test" <${rawUser}>`,
        to: rawUser, // Send to self
        subject: `[SMTP Test Success] ${config.name}`,
        text: `This is a successful SMTP connection test from VoxAura using configuration: ${config.name}`
      });

      results.push({
        name: config.name,
        port: config.port,
        secure: config.secure,
        success: true,
        messageId: info.messageId
      });
    } catch (err) {
      console.error(`[SMTP Test] Config ${config.name} failed:`, err.message);
      results.push({
        name: config.name,
        port: config.port,
        secure: config.secure,
        success: false,
        error: err.message
      });
    }
  }

  res.json({ results });
});



// Vobiz Outbound Answer webhook (supports path params to prevent carrier query parameter stripping)
app.post([
  '/api/vobiz/outbound-answer',
  '/api/vobiz/outbound-answer/:agentId/:customerPhone',
  '/api/vobiz/outbound-answer/:agentId/:customerPhone/:contactId'
], async (req, res) => {
  const agentId = req.params.agentId || req.query.agentId || '';
  const contactId = req.params.contactId || req.query.contactId || '';

  // Verify wallet balance
  let hasBalance = true;
  let balance = 0;
  if (supabase && agentId && agentId !== 'default' && agentId !== 'new') {
    try {
      const { data: agent } = await supabase
        .from('agents')
        .select('organization_id')
        .eq('id', agentId)
        .maybeSingle();

      if (agent && agent.organization_id) {
        const { data: org } = await supabase
          .from('voice_organizations')
          .select('wallet_balance')
          .eq('id', agent.organization_id)
          .maybeSingle();

        if (org && org.wallet_balance !== undefined && org.wallet_balance !== null) {
          balance = Number(org.wallet_balance) || 0;
          if (balance <= 0) {
            hasBalance = false;
          }
        }
      }
    } catch (err) {
      console.error('[Vobiz Outbound Answer Balance Check] Error:', err);
    }
  }

  if (!hasBalance) {
    console.log(`[Vobiz Outbound Answer] Blocking call bridge for agent ${agentId}. Insufficient balance: ₹${balance}`);
    res.type('text/xml');
    res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak voice="WOMAN" language="en-US">Sorry, the account has insufficient balance to complete this call. Please recharge your wallet.</Speak>
  <Hangup />
</Response>`);
    return;
  }
  
  // Resolve customer phone dynamically from path params, query params, or webhook body
  let customerPhone = req.params.customerPhone || req.query.customerPhone || req.body.To || req.body.to || req.query.To || req.query.to || '';
  if (!customerPhone) {
    customerPhone = req.body.From || req.body.from || req.query.From || req.query.from || '';
  }

  const callUuid = req.body.CallUUID || req.body.call_uuid || req.body.CallSid || req.body.call_sid || req.query.call_uuid || req.query.CallUUID || '';
  console.log(`[Vobiz Webhook] Outbound call answered for contactId=${contactId}, agentId=${agentId}, CallUUID=${callUuid}, Customer Phone: ${customerPhone || 'N/A'}`);

  if (supabase && contactId && contactId !== 'direct') {
    try {
      await supabase
        .from('campaign_contacts')
        .update({ status: 'answered', call_sid: callUuid })
        .eq('id', contactId);
    } catch (err) {
      console.error('[Vobiz Webhook] Error updating status:', err);
    }
  }

  const host = req.headers.host;
  const protocol = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';

  // Check if we have context stored for this callUuid to append it to the websocket URL
  let contextData = activeCallContexts.get(callUuid);
  if (!contextData && customerPhone) {
    const cleanPhone = customerPhone.replace(/[^\d]/g, '');
    if (cleanPhone) {
      const phoneKey = cleanPhone.slice(-10);
      contextData = activeCallContextsByPhone.get(phoneKey);
      if (contextData) {
        console.log(`[Vobiz Webhook] Resolved context from phone key ${phoneKey} for CallUUID ${callUuid}`);
        activeCallContexts.set(callUuid, contextData);
      }
    }
  }

  let streamUrl = `${protocol}://${host}/vobiz-stream/${agentId}/${contactId || 'direct'}?callUuid=${callUuid}&amp;customerPhone=${encodeURIComponent(customerPhone || '')}`;
  if (contextData) {
    streamUrl += `&amp;context=${encodeURIComponent(JSON.stringify(contextData))}`;
  }

  if (callUuid) {
    startVobizRecording(callUuid, host);
  }

  res.type('text/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-l16;rate=8000">${streamUrl}</Stream>
  <Hangup />
</Response>`);
});

// Vobiz Transfer Callback webhook
app.post('/api/vobiz/transfer-callback', async (req, res) => {
  const targetNumberRaw = req.query.targetNumber || process.env.DEFAULT_HANDOVER_NUMBER || '915555555555';
  const callerIdRaw = req.query.callerId || process.env.VOBIZ_CALLER_ID || '';
  
  // Strip leading '+' sign as Vobiz/telephony gateways do not support the '+' symbol in VoiceXML Dialing
  const targetNumber = targetNumberRaw.replace(/^\+/, '');
  const callerId = callerIdRaw.replace(/^\+/, '');
  
  console.log(`[Vobiz Transfer Webhook] Transferring call to: ${targetNumber} (raw: ${targetNumberRaw}), callerId: ${callerId} (raw: ${callerIdRaw})`);
  const host = req.headers.host;
  const protocol = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  
  // Set the action callback URL to events so we receive the Dial duration upon completion
  const actionUrl = `${protocol}://${host}/api/vobiz/events?action=dial-ended`;
  
  res.type('text/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak voice="WOMAN" language="en-US">Please hold while I connect you to a human agent...</Speak>
  <Dial action="${actionUrl}" callerId="${callerId}">
    <Number>${targetNumber}</Number>
  </Dial>
</Response>`);
});

// Vobiz Whisper webhook
app.post('/api/vobiz/whisper', async (req, res) => {
  console.log(`[Vobiz Whisper Webhook] Playing voice whisper to human agent.`);
  
  res.type('text/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak voice="WOMAN" language="en-US">Incoming call transfer from the AI assistant. Press 1 to connect.</Speak>
</Response>`);
});


// Vobiz Events webhook (supports both GET and POST)
app.all('/api/vobiz/events', async (req, res) => {
  const { contactId } = req.query;
  const method = req.method;
  let params = method === 'GET' ? req.query : req.body;

  // Vobiz Recording API callbacks wrap the JSON payload inside a string under the "response" key
  if (params.response && typeof params.response === 'string') {
    try {
      const parsed = JSON.parse(params.response);
      params = { ...params, ...parsed };
      console.log(`[Vobiz Event] Parsed nested 'response' JSON:`, JSON.stringify(parsed));
    } catch (e) {
      console.error(`[Vobiz Event] Error parsing nested 'response' JSON:`, e.message);
    }
  }

  const event = params.event;
  const status = params.status || params.CallStatus || '';
  
  console.log(`[Vobiz Event] Call event (${method}): contactId=${contactId}, event=${event}, status=${status}, query:`, JSON.stringify(req.query), `body:`, JSON.stringify(req.body));

  const callUuid = params.CallUUID || params.call_uuid || params.calluuid || params.CallSid || params.call_sid || params.callsid || req.query.CallUUID || req.query.call_uuid || req.query.calluuid || req.query.CallSid || req.query.call_sid || '';
  const finalDuration = Number(params.Duration || params.duration || params.Billsec || params.billsec || params.BillDuration || params.bill_duration || req.query.Duration || req.query.duration || req.query.Billsec || req.query.billsec || req.query.BillDuration || req.query.bill_duration || 0);
  const dialDuration = Number(params.DialCallDuration || params.dial_call_duration || req.query.DialCallDuration || req.query.dial_call_duration || 0);

  const isDialEnded = (req.query.action === 'dial-ended');

  // If a call event is received, find and update/log the call log
  if (supabase && callUuid) {
    try {
      const recordingUrl = params.RecordUrl || params.RecordURL || params.recording_url || params.RecordingUrl || params.RecordingURL || params.recordingUrl || params.record_url || params.recordUrl || req.query.RecordUrl || req.query.RecordURL || req.query.RecordingUrl || req.query.RecordingURL || req.query.recordingUrl || req.query.record_url || req.query.recordUrl || '';
      if (recordingUrl) {
        pendingCallRecordings.set(callUuid, recordingUrl);
        console.log(`[Vobiz Event] Cached pending recording URL for CallUUID ${callUuid}: ${recordingUrl}`);
      }

      console.log(`[Vobiz Event] Processing event for CallUUID ${callUuid}. Vobiz Total Duration: ${finalDuration}s, Dial (Human) Duration: ${dialDuration}s, isDialEnded: ${isDialEnded}`);
      
      // Fetch the call log matching call_sid
      const { data: callLog, error: fetchErr } = await supabase
        .from('call_logs')
        .select('*')
        .eq('call_sid', callUuid)
        .maybeSingle();

      if (fetchErr) {
        console.error(`[Vobiz Event] Error fetching call log for UUID ${callUuid}:`, fetchErr.message);
      } else if (callLog) {
        // Append diagnostic event payload to transcript for remote debugging
        const debugText = `${callLog.transcript || ''}\n\n[DEBUG EVENT] Method: ${method}, Action: ${req.query.action || 'none'}, Params: ${JSON.stringify(params)}, Query: ${JSON.stringify(req.query)}`;
        await supabase
          .from('call_logs')
          .update({ transcript: debugText })
          .eq('id', callLog.id);

        const recordingUrl = params.RecordUrl || params.RecordURL || params.recording_url || params.RecordingUrl || params.RecordingURL || params.recordingUrl || params.record_url || params.recordUrl || req.query.RecordUrl || req.query.RecordURL || req.query.RecordingUrl || req.query.RecordingURL || req.query.recordingUrl || req.query.record_url || req.query.recordUrl || '';

        // Combine AI leg + Human transfer leg accurately without double-padding (dashboard adds +15s buffer)
        const prevDetails = (callLog.lead_details && typeof callLog.lead_details === 'object') ? callLog.lead_details : {};
        const prevAi = Number(prevDetails.ai_duration_seconds || callLog.duration_seconds || 0);
        const prevHuman = Number(prevDetails.human_duration_seconds || 0);
        let hasNewDuration = false;
        let newDuration = 0;
        let nextLeadDetails = null;

        if (isDialEnded) {
          const humanLeg = dialDuration > 0
            ? dialDuration
            : Number(params.DialBLegDuration || params.DialHangupDuration || params.DialDuration || 0);
          const nextHuman = Math.max(prevHuman, humanLeg);
          newDuration = prevAi + nextHuman;
          nextLeadDetails = {
            ...prevDetails,
            ai_duration_seconds: prevAi,
            human_duration_seconds: nextHuman,
            raw_total_duration_seconds: newDuration,
            human_transfer_attempted: true
          };
          hasNewDuration = newDuration > (callLog.duration_seconds || 0);
        } else if (finalDuration > 0) {
          newDuration = Math.max(finalDuration, prevAi + prevHuman);
          if (prevHuman === 0 && finalDuration > prevAi) {
            nextLeadDetails = {
              ...prevDetails,
              ai_duration_seconds: finalDuration,
              human_duration_seconds: 0,
              raw_total_duration_seconds: finalDuration
            };
          }
          hasNewDuration = newDuration > (callLog.duration_seconds || 0);
        }

        if (hasNewDuration || recordingUrl || nextLeadDetails) {
          const updatePayload = {};
          if (nextLeadDetails) {
            updatePayload.lead_details = nextLeadDetails;
          }
          if (recordingUrl) {
            updatePayload.recording_url = recordingUrl;
            console.log(`[Vobiz Event] Found recording URL for call ${callLog.id}: ${recordingUrl}`);
          }

          if (hasNewDuration) {
            const RATE_PER_MINUTE = 3.5; // ₹3.5/min
            const RATE_PER_SECOND = RATE_PER_MINUTE / 60;
            const calculatedCost = newDuration * RATE_PER_SECOND;
            const finalCost = Number(calculatedCost.toFixed(4));
            
            const additionalCost = Number((finalCost - (callLog.cost || 0)).toFixed(4));

            console.log(`[Vobiz Event] Updating call log ${callLog.id}: New Duration: ${newDuration}s (Padded/Bridged), New Cost: ₹ ${finalCost}, Additional Cost: ₹${additionalCost}`);

            // Fetch current wallet balance
            let currentWalletBalance = 0;
            const { data: orgData, error: orgErr } = await supabase
              .from('voice_organizations')
              .select('wallet_balance')
              .eq('id', callLog.organization_id)
              .maybeSingle();
            
            if (!orgErr && orgData) {
              currentWalletBalance = Number(orgData.wallet_balance) || 0;
            } else if (orgErr) {
              console.error('[Supabase Event Hook] Error fetching wallet balance:', orgErr.message);
            }

            // Deduct additional cost if any
            if (additionalCost > 0) {
              const newBalance = Number((currentWalletBalance - additionalCost).toFixed(4));
              
              const { error: balanceUpdateErr } = await supabase
                .from('voice_organizations')
                .update({ wallet_balance: newBalance })
                .eq('id', callLog.organization_id);

              if (balanceUpdateErr) {
                console.error('[Supabase Event Hook] Error updating wallet balance:', balanceUpdateErr.message);
              } else {
                console.log(`[Supabase Event Hook] Deducted additional ₹${additionalCost} from Org ${callLog.organization_id}. Old Balance: ₹${currentWalletBalance}, New Balance: ₹${newBalance}`);
              }
            }

            updatePayload.duration_seconds = newDuration;
            updatePayload.cost = finalCost;
          }

          console.log(`[Vobiz Event] Updating call log ${callLog.id} with payload:`, JSON.stringify(updatePayload));
          const { error: updateErr } = await supabase
            .from('call_logs')
            .update(updatePayload)
            .eq('id', callLog.id);

          if (updateErr) {
            console.error(`[Vobiz Event] Error updating call log ${callLog.id}:`, updateErr.message);
          } else {
            console.log(`[Vobiz Event] Call log ${callLog.id} updated successfully.`);
          }
        } else {
          console.log(`[Vobiz Event] Skipped update: newDuration (${newDuration}s) is not greater than existing duration_seconds (${callLog.duration_seconds || 0}s) and no recording URL was found.`);
        }
      } else {
        console.log(`[Vobiz Event] No call log found in DB with call_sid=${callUuid}. Checking if call was missed/failed.`);
        
        const isMissedStatus = ['busy', 'no-answer', 'failed', 'timeout'].includes(String(status).toLowerCase()) ||
                               (String(status).toLowerCase() === 'completed' && finalDuration === 0 && !isDialEnded);
                               
        if (isMissedStatus) {
          let resolvedAgentId = req.query.agentId || req.body.agentId || '';
          let resolvedOrgId = '';
          
          const fromPhone = params.From || params.from || '';
          const toPhone = params.To || params.to || '';
          const direction = params.Direction || params.direction || 'outbound';
          
          if (!resolvedAgentId) {
            const virtualNumber = direction === 'inbound' ? toPhone : fromPhone;
            if (virtualNumber) {
              const cleanVirtual = virtualNumber.replace(/[^\d+]/g, '');
              console.log(`[Vobiz Event] Looking up agent by telephone number: "${cleanVirtual}"`);
              const { data: agent } = await supabase
                .from('agents')
                .select('id, organization_id')
                .or(`telephone_number.ilike.%${cleanVirtual.slice(-10)}%`)
                .maybeSingle();
              if (agent) {
                resolvedAgentId = agent.id;
                resolvedOrgId = agent.organization_id;
              }
            }
          } else {
            const { data: agent } = await supabase
              .from('agents')
              .select('organization_id')
              .eq('id', resolvedAgentId)
              .maybeSingle();
            if (agent) {
              resolvedOrgId = agent.organization_id;
            }
          }
          
          if (resolvedOrgId && resolvedAgentId) {
            let logStatus = 'failed';
            const lowerStatus = String(status).toLowerCase();
            if (lowerStatus.includes('busy')) logStatus = 'busy';
            else if (lowerStatus.includes('no-answer') || lowerStatus.includes('no_answer')) logStatus = 'no-answer';
            
            console.log(`[Vobiz Event] Logging missed call for Org=${resolvedOrgId}, Agent=${resolvedAgentId}, CallUUID=${callUuid}, Status=${logStatus}`);
            
            await supabase
              .from('call_logs')
              .insert({
                organization_id: resolvedOrgId,
                agent_id: resolvedAgentId,
                from_phone_number: fromPhone,
                to_phone_number: toPhone,
                duration_seconds: 0,
                status: logStatus,
                transcript: `[SYSTEM]: Call was not answered. Status: ${logStatus.toUpperCase()}.`,
                cost: 0,
                call_sid: callUuid
              });
          } else {
            console.warn(`[Vobiz Event] Could not resolve agent/org to log missed call. resolvedAgentId=${resolvedAgentId}, resolvedOrgId=${resolvedOrgId}`);
          }
        }
      }
    } catch (err) {
      console.error('[Vobiz Event] Exception in completed call processing:', err);
    }
  }

  if (supabase && contactId && contactId !== 'direct') {
    try {
      let contactStatus = 'pending';
      if (status === 'busy') contactStatus = 'busy';
      else if (status === 'no-answer') contactStatus = 'no-answer';
      else if (status === 'failed') contactStatus = 'failed';
      else if (status === 'completed') contactStatus = 'completed';

      if (contactStatus !== 'pending') {
        await supabase
          .from('campaign_contacts')
          .update({ status: contactStatus })
          .eq('id', contactId);
      }
    } catch (err) {
      console.error('[Vobiz Event] Error updating status:', err);
    }
  }

  if (req.query.action === 'dial-ended') {
    res.type('text/xml');
    return res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Hangup />
</Response>`);
  }

  if (params.action === 'dial-ended') {
    const dialStatus = String(params.DialStatus || params.CallStatus || '').toLowerCase();
    const wasAnswered = dialStatus === 'completed' || dialStatus === 'answered';
    if (!wasAnswered) {
      console.log(`[Plivo Transfer Fallback] Transfer unanswered (status=${dialStatus || 'unknown'}) for ${callUuid}; flagging callback.`);
      if (supabase && callUuid) {
        try {
          const { data: cl } = await supabase
            .from('call_logs')
            .select('id, organization_id, from_phone_number, lead_details')
            .eq('call_sid', callUuid)
            .maybeSingle();
          if (cl) {
            const nextDetails = {
              ...(cl.lead_details || {}),
              human_callback_promised: true,
              callback_resolved: false,
              callback_reason: `Transfer unanswered (${dialStatus || 'no-answer'})`
            };
            await supabase.from('call_logs').update({ lead_details: nextDetails }).eq('id', cl.id);

            const cleanNum = String(cl.from_phone_number || '').replace(/\D/g, '').slice(-10);
            if (cleanNum.length >= 7) {
              const { data: leadRow } = await supabase
                .from('leads')
                .select('id, metadata')
                .eq('org_id', cl.organization_id)
                .ilike('phone_number', `%${cleanNum}`)
                .limit(1)
                .maybeSingle();
              if (leadRow) {
                const m = typeof leadRow.metadata === 'object' && leadRow.metadata ? leadRow.metadata : {};
                await supabase.from('leads').update({
                  metadata: {
                    ...m,
                    human_callback_promised: true,
                    callback_resolved: false,
                    callback_reason: nextDetails.callback_reason
                  }
                }).eq('id', leadRow.id);
              }
            }
          }
        } catch (cbErr) {
          console.error('[Plivo Transfer Fallback] Error flagging callback:', cbErr.message);
        }
      }
      res.type('text/xml');
      return res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak language="hi-IN">माफ़ कीजिए, अभी हमारे प्रतिनिधि कॉल नहीं उठा पा रहे हैं। हमारी टीम आपको जल्द ही वापस कॉल करेगी। धन्यवाद।</Speak>
  <Hangup />
</Response>`);
    }
    res.type('text/xml');
    return res.send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup /></Response>');
  }

  res.status(200).send('OK');
});

// Start campaign API
app.post('/api/campaigns/start', async (req, res) => {
  const { campaignId } = req.body;
  if (!campaignId) {
    return res.status(400).json({ error: 'Missing campaignId' });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'Supabase client not initialized' });
  }

  try {
    // Fetch campaign to get organization_id
    const { data: fetchCampaign, error: fetchErr } = await supabase
      .from('voice_campaigns')
      .select('organization_id')
      .eq('id', campaignId)
      .maybeSingle();

    if (fetchErr || !fetchCampaign) {
      return res.status(404).send('Campaign not found');
    }

    // Verify wallet balance
    const { data: orgData, error: orgErr } = await supabase
      .from('voice_organizations')
      .select('wallet_balance')
      .eq('id', fetchCampaign.organization_id)
      .maybeSingle();

    if (!orgErr && orgData && orgData.wallet_balance !== undefined && orgData.wallet_balance !== null) {
      const balance = Number(orgData.wallet_balance) || 0;
      if (balance <= 0) {
        return res.status(400).send('Insufficient wallet balance. Please recharge your wallet.');
      }
    }

    const { data: campaign, error } = await supabase
      .from('voice_campaigns')
      .update({ status: 'running' })
      .eq('id', campaignId)
      .select()
      .single();

    if (error || !campaign) {
      return res.status(404).send('Campaign not found or failed to update');
    }

    // If n8n webhook URL is set, trigger n8n and do not run internal queue
    const n8nVoiceCampaignUrl = process.env.N8N_VOICE_CAMPAIGN_WEBHOOK_URL;
    if (n8nVoiceCampaignUrl) {
      // Fetch all pending contacts for this campaign
      const { data: pendingContacts, error: contactsErr } = await supabase
        .from('campaign_contacts')
        .select('*')
        .eq('campaign_id', campaignId)
        .eq('status', 'pending')
        .range(0, 9999);

      if (!contactsErr && pendingContacts && pendingContacts.length > 0) {
        console.log(`[Campaign API] Triggering n8n voice campaign webhook for campaign ${campaignId} with ${pendingContacts.length} contacts...`);
        // Trigger n8n webhook asynchronously
        fetch(n8nVoiceCampaignUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            campaign_id: campaignId,
            agent_id: campaign.agent_id,
            contacts: pendingContacts.map(c => ({
              id: c.id,
              name: c.name,
              phone_number: c.phone_number
            }))
          })
        }).catch(err => console.error('[Campaign API] Error triggering n8n webhook:', err.message));
      }
    } else {
      runCampaignQueue(campaignId);
    }

    return res.json({ success: true, campaign });
  } catch (err) {
    console.error('[Campaign API] Error starting campaign:', err);
    return res.status(500).send(err.message);
  }
});

// Pause campaign API
app.post('/api/campaigns/pause', async (req, res) => {
  const { campaignId } = req.body;
  if (!campaignId) {
    return res.status(400).json({ error: 'Missing campaignId' });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'Supabase client not initialized' });
  }

  try {
    const { data: campaign, error } = await supabase
      .from('voice_campaigns')
      .update({ status: 'paused' })
      .eq('id', campaignId)
      .select()
      .single();

    if (error || !campaign) {
      return res.status(404).json({ error: 'Campaign not found or failed to update' });
    }

    activeCampaigns.set(campaignId, false);

    return res.json({ success: true, campaign });
  } catch (err) {
    console.error('[Campaign API] Error pausing campaign:', err);
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/calls/trigger', async (req, res) => {
  const { phone_number, name, agentId, contactId, context } = req.body;
  if (!phone_number) {
    return res.status(400).json({ error: 'Missing phone_number in request body' });
  }
  
  const targetAgentId = agentId || 'default';
  console.log(`[Trigger Call API] Received request to dial ${phone_number} (Name: ${name || 'N/A'}, contactId: ${contactId || 'N/A'}) for agent: ${targetAgentId}`);

  // 1. Concurrency limit protection
  const concurrencyLimit = Number(process.env.CONCURRENCY_LIMIT || 3);
  if (activeCallsCount >= concurrencyLimit) {
    console.warn(`[Trigger Call API] Concurrency limit of ${concurrencyLimit} reached (active: ${activeCallsCount}). Rejecting call to ${phone_number}.`);
    return res.status(429).json({ error: `Concurrency limit of ${concurrencyLimit} reached. Please try again in a few seconds.` });
  }

  // 2. Campaign running state verification (to respect dashboard pause state during n8n run)
  if (supabase && contactId) {
    try {
      const { data: contactData } = await supabase
        .from('campaign_contacts')
        .select('campaign_id')
        .eq('id', contactId)
        .maybeSingle();

      if (contactData && contactData.campaign_id) {
        const { data: campaignData } = await supabase
          .from('voice_campaigns')
          .select('status')
          .eq('id', contactData.campaign_id)
          .maybeSingle();

        if (campaignData && campaignData.status !== 'running') {
          console.log(`[Trigger Call API] Blocked call to ${phone_number} because campaign ${contactData.campaign_id} status is ${campaignData.status}`);
          return res.status(400).json({ error: `Campaign is not running (current status: ${campaignData.status})` });
        }
      }
    } catch (err) {
      console.error('[Trigger Call API] Error verifying campaign status:', err.message);
    }
  }

  try {
    const contact = {
      id: contactId || undefined,
      phone_number: phone_number,
      name: name || 'Direct Call Lead'
    };
    
    const result = await initiateOutboundCall(contact, targetAgentId);
    
    // Store custom lead context if provided
    const callUuid = result.callSid || 'simulated';
    if (context) {
      activeCallContexts.set(callUuid, context);
      console.log(`[Trigger Call API] Stored context for CallUUID ${callUuid}:`, JSON.stringify(context));

      const cleanPhone = phone_number.replace(/[^\d]/g, '');
      if (cleanPhone) {
        const phoneKey = cleanPhone.slice(-10);
        activeCallContextsByPhone.set(phoneKey, context);
        console.log(`[Trigger Call API] Stored context by phone key ${phoneKey}:`, JSON.stringify(context));
      }
    }

    return res.json({
      success: true,
      message: result.simulated ? 'Simulated call triggered successfully' : 'Real outbound call initiated successfully',
      callSid: callUuid,
      simulated: result.simulated
    });
  } catch (err) {
    console.error('[Trigger Call API] Error triggering call:', err);
    return res.status(500).json({ error: err.message });
  }
});

// Extract structured lead details from the conversation transcript using Gemini Flash
// Uses per-agent extraction_schema when configured, or falls back to generic fields.
async function extractLeadDetailsFromTranscript(transcriptText, apiKeys, agentConfig = null) {
  if (!transcriptText || !apiKeys || apiKeys.length === 0) {
    return {};
  }

  const apiKey = apiKeys[0];
  const url = `https://generativelanguage.googleapis.com/v1/models/gemini-2.5-flash:generateContent?key=${apiKey}`;

  const customFields = Array.isArray(agentConfig?.extraction_schema)
    ? agentConfig.extraction_schema.filter((f) => f && f.key && f.key.trim())
    : [];

  let fieldsSpec = '';
  if (customFields.length > 0) {
    fieldsSpec = customFields
      .map((f) => `- ${f.key.trim()}: ${f.description || f.label || f.key}`)
      .join('\n');
    if (!customFields.some((f) => f.key === 'human_callback_promised')) {
      fieldsSpec += '\n- human_callback_promised: boolean (true/false) — true if the AI assistant told the caller that a human representative, doctor, or team member will call them back shortly.';
    }
    if (!customFields.some((f) => f.key === 'is_voicemail')) {
      fieldsSpec += '\n- is_voicemail: boolean (true/false) indicating if the call was answered by an automated voicemail greeting, carrier operator recording, or answering machine instead of a real person.';
    }
    if (!customFields.some((f) => f.key === 'notes')) {
      fieldsSpec += '\n- notes: Any other relevant summary details mentioned.';
    }
  } else {
    fieldsSpec = `- name: Full name of the caller/lead if mentioned
- location: City/district/state of the caller if mentioned
- requirement: Primary requirement, service, or enquiry discussed
- language: The language preferred (e.g. "Hindi", "English", "Marathi")
- interested: boolean (true/false) indicating if they are interested or want a follow-up
- human_callback_promised: boolean (true/false) — true if the AI assistant told the caller that a human representative, doctor, or team member will call them back shortly.
- is_voicemail: boolean (true/false) indicating if the call was answered by an automated voicemail greeting, carrier operator recording, or answering machine instead of a real person.
- notes: Any other relevant details mentioned.`;
  }

  const prompt = `
You are an expert lead analyst. Analyze the following phone call conversation transcript between an AI voice assistant and a caller.
Extract key structured details about the caller (lead) in JSON format.

Transcript:
"""
${transcriptText}
"""

Extract the following fields if mentioned (use null if not mentioned):
${fieldsSpec}

Response MUST be a valid JSON object matching this schema. You may wrap it in a markdown code block (e.g. \`\`\`json ... \`\`\`) or return it as raw text.
  `;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [{
          parts: [{ text: prompt }]
        }]
      })
    });

    if (response.ok) {
      const result = await response.json();
      let textResponse = result.candidates?.[0]?.content?.parts?.[0]?.text;
      if (textResponse) {
        textResponse = textResponse.trim();
        // Regex to extract JSON content even if wrapped in markdown code blocks
        const jsonMatch = textResponse.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || [null, textResponse];
        const jsonText = (jsonMatch[1] || textResponse).trim();
        return JSON.parse(jsonText);
      }
    } else {
      console.error('[Gemini Extractor] Failed call to Gemini API:', response.status, await response.text());
    }
  } catch (err) {
    console.error('[Gemini Extractor] Error extracting details:', err.message);
  }

  return {};
}

// Upsert voice call lead into universal public.leads CRM table
async function syncVoiceLeadToCrm(agentConfig, customerPhone, displayLeadDetails, callDuration, finalStatus) {
  const targetDb = crmSupabase || supabase;
  if (!targetDb || !agentConfig?.organization_id || !customerPhone) return;
  const cleanDigits = String(customerPhone).replace(/\D/g, '');
  if (cleanDigits.length < 7) return;
  const last10 = cleanDigits.slice(-10);

  try {
    // Resolve main CRM org_id (handles both direct org_id and legacy voice_org_id mapping)
    let crmOrgId = agentConfig.organization_id;
    const { data: orgRow } = await targetDb
      .from('organizations')
      .select('id')
      .or(`id.eq.${agentConfig.organization_id},voice_org_id.eq.${agentConfig.organization_id}`)
      .limit(1)
      .maybeSingle();
    if (orgRow?.id) {
      crmOrgId = orgRow.id;
    }

    const extractedName =
      displayLeadDetails?.patient_name ||
      displayLeadDetails?.caller_name ||
      displayLeadDetails?.name ||
      displayLeadDetails?.full_name ||
      null;

    // Resolve custom category (e.g. osmo_dealer, dealer, customer, technician, dead_lead, unfiltered)
    const validOsmoCategories = ['osmo_dealer', 'dealer', 'customer', 'technician', 'dead_lead', 'unfiltered'];
    let resolvedCategory = String(displayLeadDetails?.osmo_category || displayLeadDetails?.category || '').toLowerCase().trim().replace(/\s+/g, '_');
    const intentStr = String(displayLeadDetails?.caller_intent || '').toLowerCase().trim();
    if (!validOsmoCategories.includes(resolvedCategory)) {
      if (intentStr === 'new_purchase' || intentStr === 'service_complaint' || intentStr === 'spare_part') {
        resolvedCategory = 'customer';
      } else if (intentStr === 'dealership') {
        resolvedCategory = 'dealer';
      } else if (intentStr === 'technician_job') {
        resolvedCategory = 'technician';
      } else {
        resolvedCategory = '';
      }
    }

    // Derive universal Lead Score (0-100) & Lead Quality (HOT/WARM/COLD) for voice leads
    let voiceScore = Number(displayLeadDetails?.lead_score);
    if (!Number.isFinite(voiceScore) || voiceScore <= 0) {
      const priorityStr = String(displayLeadDetails?.priority_category || '').toLowerCase();
      const statusStr = String(displayLeadDetails?.lead_status || '').toLowerCase();
      const opdStr = String(displayLeadDetails?.opd_visit || '').toLowerCase();
      const isVoicemail = finalStatus === 'voicemail' || displayLeadDetails?.is_voicemail === true;

      if (isVoicemail || callDuration < 10 || opdStr.includes('not interested') || displayLeadDetails?.interested === false || resolvedCategory === 'dead_lead') {
        voiceScore = 15;
      } else if (
        priorityStr.includes('priority 1') ||
        priorityStr.includes('priority 5') ||
        statusStr.includes('qualified') ||
        statusStr.includes('booked') ||
        statusStr.includes('emergency') ||
        opdStr === 'interested' ||
        intentStr === 'new_purchase' ||
        intentStr === 'dealership' ||
        intentStr === 'spare_part' ||
        displayLeadDetails?.interested === true ||
        displayLeadDetails?.human_callback_promised === true
      ) {
        voiceScore = 85;
      } else if (callDuration >= 30 || priorityStr.includes('priority') || statusStr.includes('verification') || intentStr === 'service_complaint' || intentStr === 'technician_job') {
        voiceScore = 45;
      } else {
        voiceScore = 20;
      }
    }
    const voiceQuality = voiceScore > 50 ? 'HOT' : voiceScore >= 25 ? 'WARM' : 'COLD';

    const voiceMeta = {
      ...displayLeadDetails,
      ...(resolvedCategory ? { osmo_category: resolvedCategory, lead_type: resolvedCategory, category: resolvedCategory } : {}),
      lead_score: voiceScore,
      lead_quality: voiceQuality,
      lead_temperature: voiceQuality,
      channel: 'voice',
      source: 'voice_call',
      agent_name: agentConfig.name || 'Voice Agent',
      last_call_duration: callDuration,
      last_call_status: finalStatus,
      last_call_at: new Date().toISOString()
    };

    const { data: existingLead } = await targetDb
      .from('leads')
      .select('id, name, notes, metadata, osmo_category')
      .eq('org_id', crmOrgId)
      .ilike('phone_number', `%${last10}`)
      .or('is_deleted.is.null,is_deleted.eq.false')
      .limit(1)
      .maybeSingle();

    let savedLeadId = existingLead?.id || null;
    if (existingLead) {
      const existingMeta = typeof existingLead.metadata === 'object' && existingLead.metadata ? existingLead.metadata : {};
      await targetDb
        .from('leads')
        .update({
          ...(extractedName && !existingLead.name ? { name: extractedName } : {}),
          ...(resolvedCategory ? { osmo_category: resolvedCategory } : {}),
          ...(displayLeadDetails?.notes && !existingLead.notes ? { notes: displayLeadDetails.notes } : {}),
          metadata: { ...existingMeta, ...voiceMeta },
          updated_at: new Date().toISOString()
        })
        .eq('id', existingLead.id);
      console.log(`[Lead CRM] Updated existing lead ${existingLead.id} for ${last10} (category: ${resolvedCategory || 'unchanged'})`);
    } else {
      const { data: insertedLead, error: insertErr } = await targetDb
        .from('leads')
        .insert({
          org_id: crmOrgId,
          phone_number: cleanDigits,
          name: extractedName,
          stage: 'new',
          source: 'voice_call',
          ...(resolvedCategory ? { osmo_category: resolvedCategory } : {}),
          notes: displayLeadDetails?.notes || null,
          metadata: voiceMeta
        })
        .select('id')
        .maybeSingle();
      if (insertErr) {
        console.error('[Lead CRM] Error inserting voice lead:', insertErr.message);
      } else {
        savedLeadId = insertedLead?.id || null;
        console.log(`[Lead CRM] Inserted new voice lead for ${cleanDigits} in org ${crmOrgId} (category: ${resolvedCategory || 'none'})`);
      }
    }

    // Post-call partner/technician routing & WhatsApp follow-up automation (when pincode/intent present)
    if (savedLeadId && (intentStr || displayLeadDetails?.wants_whatsapp_catalog)) {
      runPostCallWhatsAppAutomation(targetDb, crmOrgId, savedLeadId, agentConfig, cleanDigits, extractedName, displayLeadDetails, voiceMeta).catch((err) => {
        console.error('[Post-Call Automation] Error:', err.message);
      });
    }
  } catch (err) {
    console.error('[Lead CRM] Failed to sync voice lead:', err.message);
  }
}

// Post-call WhatsApp follow-up + Local Partner/Technician routing by pincode
async function runPostCallWhatsAppAutomation(targetDb, crmOrgId, leadId, agentConfig, callerPhone, callerName, details, existingMeta) {
  const { data: settings } = await targetDb
    .from('organization_settings')
    .select('whatsapp_token, whatsapp_phone_id')
    .eq('org_id', crmOrgId)
    .maybeSingle();

  const whatsappNumRaw = String(details?.whatsapp_number || callerPhone || '').replace(/\D/g, '');
  const targetWa = whatsappNumRaw.length === 10 ? `91${whatsappNumRaw}` : whatsappNumRaw;
  const pincode = String(details?.pincode || '').replace(/\D/g, '').slice(0, 6);
  const intent = String(details?.caller_intent || '').toLowerCase();

  let matchedPartner = null;
  let matchedTechnician = null;

  if (pincode.length === 6) {
    const { data: partners } = await targetDb
      .from('leads')
      .select('id, name, phone_number, osmo_category, metadata')
      .eq('org_id', crmOrgId)
      .in('osmo_category', ['osmo_dealer', 'technician'])
      .filter('metadata->>pincode', 'eq', pincode)
      .limit(10);

    if (Array.isArray(partners)) {
      matchedPartner = partners.find((p) => p.osmo_category === 'osmo_dealer') || null;
      matchedTechnician = partners.find((p) => p.osmo_category === 'technician') || null;
    }
  }

  // Check if intro/catalog was already sent recently to avoid duplicate sends
  let alreadySentCatalog = false;
  if (targetWa.length >= 10) {
    const { data: conv } = await targetDb
      .from('conversations')
      .select('id')
      .eq('org_id', crmOrgId)
      .ilike('phone_number', `%${targetWa.slice(-10)}`)
      .limit(1)
      .maybeSingle();
    if (conv?.id) {
      const { data: recentMsgs } = await targetDb
        .from('messages')
        .select('id, content')
        .eq('conversation_id', conv.id)
        .eq('sender', 'bot')
        .order('timestamp', { ascending: false })
        .limit(10);
      alreadySentCatalog = (recentMsgs || []).some((m) =>
        /catalog|brochure|osmo ro/i.test(String(m.content || ''))
      );
    }
  }

  const sendWhatsAppText = async (toPhone, bodyText) => {
    if (!settings?.whatsapp_token || !settings?.whatsapp_phone_id || !toPhone) return false;
    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${settings.whatsapp_phone_id}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.whatsapp_token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: toPhone,
          type: 'text',
          text: { body: bodyText }
        })
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        console.warn(`[Post-Call WhatsApp] Send to ${toPhone} returned ${res.status}: ${txt}`);
        return false;
      }
      return true;
    } catch (e) {
      console.warn(`[Post-Call WhatsApp] Error sending to ${toPhone}:`, e.message);
      return false;
    }
  };

  let callerWaSent = false;
  if ((details?.wants_whatsapp_catalog === true || String(details?.wants_whatsapp_catalog).toLowerCase() === 'true') && !alreadySentCatalog && targetWa.length >= 10) {
    const partnerLine = (intent === 'new_purchase' && matchedPartner)
      ? `\n\nYour local Osmo RO partner (${matchedPartner.name || 'Partner'}): +${String(matchedPartner.phone_number).replace(/\D/g, '')}`
      : '';
    const msg = `Namaste ${callerName || 'Sir/Ma\'am'}, thank you for calling Osmo RO Systems! As discussed on the call, our team is sharing your requested product details.${partnerLine}\n\nFor any assistance, reply here.`;
    callerWaSent = await sendWhatsAppText(targetWa, msg);
  }

  // Notify matched partner / technician / sales team
  const summaryNote = `New Voice Lead (${intent || 'enquiry'}): ${callerName || 'Caller'} | +${targetWa} | Pincode: ${pincode || 'N/A'} | ${details?.call_summary || details?.notes || ''}`;
  if (intent === 'new_purchase' && matchedPartner?.phone_number) {
    await sendWhatsAppText(String(matchedPartner.phone_number).replace(/\D/g, ''), summaryNote);
  } else if (intent === 'service_complaint') {
    if (matchedTechnician?.phone_number) {
      await sendWhatsAppText(String(matchedTechnician.phone_number).replace(/\D/g, ''), `Service Job: ${summaryNote}`);
    }
    if (matchedPartner?.phone_number) {
      await sendWhatsAppText(String(matchedPartner.phone_number).replace(/\D/g, ''), `Service Alert: ${summaryNote}`);
    }
    if (!matchedTechnician && !matchedPartner && agentConfig?.transfer_number) {
      await sendWhatsAppText(String(agentConfig.transfer_number).replace(/\D/g, ''), `Unassigned Service Alert (Sales): ${summaryNote}`);
    }
  } else if (intent === 'dealership' && agentConfig?.transfer_number) {
    await sendWhatsAppText(String(agentConfig.transfer_number).replace(/\D/g, ''), `Dealership Lead: ${summaryNote}`);
  }

  await targetDb
    .from('leads')
    .update({
      metadata: {
        ...existingMeta,
        ...(matchedPartner ? { assigned_partner_name: matchedPartner.name, assigned_partner_phone: matchedPartner.phone_number } : {}),
        ...(matchedTechnician ? { assigned_technician_name: matchedTechnician.name, assigned_technician_phone: matchedTechnician.phone_number } : {}),
        whatsapp_followup_sent: callerWaSent,
        whatsapp_already_sent_skipped: alreadySentCatalog
      }
    })
    .eq('id', leadId);
}

// Sync call logs dynamically to Google Sheets webhook URL if configured
async function triggerGoogleSheetsSync(organizationId, callData) {
  if (!supabase || !organizationId) return;
  try {
    const { data: org } = await supabase
      .from('voice_organizations')
      .select('google_sheets_webhook_url')
      .eq('id', organizationId)
      .maybeSingle();

    if (org && org.google_sheets_webhook_url) {
      console.log(`[Google Sheets Sync] Triggering webhook post to: ${org.google_sheets_webhook_url}`);
      const response = await fetch(org.google_sheets_webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(callData)
      });
      console.log(`[Google Sheets Sync] Webhook responded with status: ${response.status}`);
    }
  } catch (err) {
    console.error(`[Google Sheets Sync] Webhook post failed:`, err.message);
  }
}

// Send notification email containing structured lead details via SMTP/nodemailer
async function sendLeadDetailsEmail(agentConfig, leadDetails, callMetadata) {
  const rawHost = (process.env.SMTP_HOST || '').trim().replace(/^["']|["']$/g, '');
  const rawUser = (process.env.SMTP_USER || '').trim().replace(/^["']|["']$/g, '');
  const rawPass = (process.env.SMTP_PASS || '').trim().replace(/^["']|["']$/g, '');
  const rawPort = (process.env.SMTP_PORT || '').trim().replace(/^["']|["']$/g, '');

  const host = rawHost;
  const port = Number(rawPort || 465);
  const user = rawUser;
  const pass = rawPass;
  const fromEmail = process.env.SMTP_FROM_EMAIL || (user ? `"VoxAura Notifications" <${user}>` : '');

  if (!host || !user || !pass) {
    console.log('[Email Automation] SMTP credentials not fully configured or empty after trimming. Skipping email dispatch.');
    return;
  }

  // 1. Resolve notification email
  let toEmail = agentConfig.notification_email;
  if (!toEmail) {
    console.log('[Email Automation] No notification email configured on agent settings. Fetching organization admin email fallback...');
    try {
      if (supabase) {
        const { data: memberData, error: memberErr } = await supabase
          .from('organization_members')
          .select('profiles(email)')
          .eq('organization_id', agentConfig.organization_id)
          .eq('role', 'admin')
          .maybeSingle();

        if (!memberErr && memberData && memberData.profiles && memberData.profiles.email) {
          toEmail = memberData.profiles.email;
          console.log(`[Email Automation] Resolved fallback admin email: ${toEmail}`);
        }
      }
    } catch (e) {
      console.error('[Email Automation] Error fetching admin fallback email:', e.message);
    }
  }

  if (!toEmail) {
    console.log('[Email Automation] No recipient email address could be resolved. Aborting email dispatch.');
    return;
  }

  console.log(`[Email Automation] Dispatching lead details email to ${toEmail}...`);

  // 2. Format details into HTML
  let detailsHtml = '';
  let detailsObj = leadDetails || {};
  if (typeof detailsObj === 'string') {
    try {
      detailsObj = JSON.parse(detailsObj);
    } catch (e) {
      console.error('[Email Automation] Failed to parse leadDetails string payload inside sendLeadDetailsEmail:', e.message);
      detailsObj = { raw_payload: detailsObj };
    }
  }

  for (const [key, value] of Object.entries(detailsObj)) {
    const formattedKey = key
      .split('_')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
    detailsHtml += `
      <tr>
        <td style="padding: 10px; border-bottom: 1px solid #eee; font-weight: bold; width: 40%; text-transform: capitalize; color: #4b5563;">${formattedKey}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; color: #1f2937;">${JSON.stringify(value).replace(/^"|"$/g, '')}</td>
      </tr>
    `;
  }

  const emailHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 20px auto; padding: 25px; border: 1px solid #e5e7eb; border-radius: 16px; background-color: #ffffff; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
      <div style="text-align: center; margin-bottom: 25px;">
        <h2 style="color: #6366f1; margin: 0 0 8px 0; font-size: 24px; font-weight: 800;">Lead Qualified! 🎉</h2>
        <p style="color: #6b7280; font-size: 14px; margin: 0;">AI Voice Agent <strong>${agentConfig.name}</strong> has gathered the following details.</p>
      </div>
      
      <h3 style="color: #111827; font-size: 16px; font-weight: 700; margin: 20px 0 10px 0; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px;">Lead Details</h3>
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 25px; font-size: 14px;">
        ${detailsHtml}
      </table>

      <h3 style="color: #111827; font-size: 16px; font-weight: 700; margin: 20px 0 10px 0; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px;">Call Information</h3>
      <table style="width: 100%; border-collapse: collapse; background-color: #f9fafb; border-radius: 12px; font-size: 13px; color: #4b5563;">
        <tr>
          <td style="padding: 12px; font-weight: 600; width: 40%;">Customer Phone</td>
          <td style="padding: 12px; color: #111827; font-weight: 500;">${callMetadata.customerPhone}</td>
        </tr>
        <tr>
          <td style="padding: 12px; font-weight: 600;">Duration</td>
          <td style="padding: 12px; color: #111827; font-weight: 500;">${Math.floor(callMetadata.durationSeconds / 60)}m ${callMetadata.durationSeconds % 60}s</td>
        </tr>
        <tr>
          <td style="padding: 12px; font-weight: 600;">Call ID</td>
          <td style="padding: 12px; font-family: monospace; font-size: 11px; color: #6b7280;">${callMetadata.callSid || 'N/A'}</td>
        </tr>
      </table>

      ${callMetadata.transcript ? `
      <h3 style="color: #111827; font-size: 16px; font-weight: 700; margin: 25px 0 10px 0; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px;">Conversation Transcript</h3>
      <div style="background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 12px; padding: 15px; font-size: 13px; color: #374151; max-height: 350px; overflow-y: auto; line-height: 1.6; font-family: monospace; white-space: pre-wrap;">${callMetadata.transcript
        .replace(/\[AGENT\]:/g, '<strong style="color: #6366f1;">Assistant:</strong>')
        .replace(/\[USER\]:/g, '<strong style="color: #10b981;">Lead:</strong>')
      }</div>
      ` : ''}

      <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 35px; border-top: 1px solid #e5e7eb; padding-top: 15px; line-height: 1.5;">
        Sent automatically by your VoxAura Voice Assistant Gateway.
      </p>
    </div>
  `;

  const resendApiKey = (process.env.RESEND_API_KEY || '').trim().replace(/^["']|["']$/g, '');

  if (resendApiKey) {
    console.log(`[Email Automation] RESEND_API_KEY found. Dispatching via Resend HTTP REST API to ${toEmail}...`);
    try {
      const fromSender = process.env.SMTP_FROM_EMAIL || 'VoxAura Leads <onboarding@resend.dev>';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${resendApiKey}`
        },
        body: JSON.stringify({
          from: fromSender,
          to: toEmail,
          subject: `[Lead Alert] ${agentConfig.name} - Details Collected for ${callMetadata.customerPhone}`,
          html: emailHtml
        })
      });

      if (res.ok) {
        const data = await res.json();
        console.log('[Email Automation] Email successfully sent via Resend API. Response ID:', data.id);
        return;
      } else {
        const errorText = await res.text();
        console.error('[Email Automation] Resend API failed. Falling back to SMTP:', errorText);
      }
    } catch (apiErr) {
      console.error('[Email Automation] Resend API connection error. Falling back to SMTP:', apiErr.message);
    }
  }

  // 3. Configure Transporter and Send (Fallback)
  try {
    const transporter = nodemailer.createTransport({
      host: host,
      port: port,
      secure: port === 465,
      auth: {
        user: user,
        pass: pass
      }
    });

    const info = await transporter.sendMail({
      from: fromEmail,
      to: toEmail,
      subject: `[Lead Alert] ${agentConfig.name} - Details Collected for ${callMetadata.customerPhone}`,
      html: emailHtml
    });

    console.log('[Email Automation] Email notification dispatched successfully:', info.messageId);
  } catch (err) {
    console.error('[Email Automation] Failed to dispatch SMTP email notification:', err.message);
  }
}

// WebSocket connection routing logic
server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const pathname = url.pathname;

  if (pathname === '/media-stream' || pathname === '/webRTC-stream' || pathname.startsWith('/vobiz-stream') || pathname.startsWith('/plivo-stream')) {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

// Handle WebSocket streams
wss.on('connection', async (ws, request) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const pathname = url.pathname;
  
  let agentId = url.searchParams.get('agentId') || url.searchParams.get('amp;agentId');
  let contactId = url.searchParams.get('contactId') || url.searchParams.get('amp;contactId');
  let callSid = url.searchParams.get('callSid') || url.searchParams.get('callUuid') || url.searchParams.get('amp;callUuid') || url.searchParams.get('amp;callSid');
  let customerPhone = url.searchParams.get('customerPhone') || url.searchParams.get('amp;customerPhone') || '';

  // Handle path-based routing for Vobiz / Plivo streams (e.g. /plivo-stream/agentId/contactId)
  if (pathname.startsWith('/vobiz-stream/') || pathname.startsWith('/plivo-stream/')) {
    const segments = pathname.split('/').filter(Boolean); // e.g. ['plivo-stream', 'agent-uuid', 'contact-uuid']
    if (segments.length >= 2) {
      agentId = segments[1];
    }
    if (segments.length >= 3) {
      contactId = segments[2];
    }
  }
  
  activeCallsCount++;
  console.log(`[WebSocket] Connected: Path=${pathname}, AgentId=${agentId}, ContactId=${contactId}, CallSid=${callSid}. Active concurrent calls: ${activeCallsCount}`);

  // WebSocket Heartbeat / Keep-alive to prevent premature carrier or gateway timeout disconnections
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  const pingInterval = setInterval(() => {
    if (!ws.isAlive) {
      console.log(`[WebSocket] Dead connection detected for call ${callSid || 'unknown'}, terminating.`);
      clearInterval(pingInterval);
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    if (ws.readyState === WebSocket.OPEN) ws.ping();
  }, 30000); // Heartbeat ping check every 30 seconds

  ws.on('close', () => clearInterval(pingInterval));

  // Safety timeouts to prevent runaway billing and voicemail loops
  const startTime = Date.now();
  let lastUserSpeechTime = Date.now();
  let hasUserSpoken = false;

  const INITIAL_USER_SPEECH_TIMEOUT_MS = 30000; // Must say something in the first 30 seconds
  const USER_INACTIVITY_TIMEOUT_MS = 25000; // Hang up if 25 seconds of silence

  const safetyInterval = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) {
      clearInterval(safetyInterval);
      return;
    }

    const elapsed = Date.now() - startTime;

    // 1. Initial user speech check (30 seconds)
    if (!hasUserSpoken && (elapsed > INITIAL_USER_SPEECH_TIMEOUT_MS)) {
      console.warn(`[Safety Guard] No customer speech detected in first 30 seconds for call ${callSid || 'unknown'}. Terminating call.`);
      clearInterval(safetyInterval);
      ws.close();
      return;
    }

    // 3. User inactivity check (25 seconds)
    if (hasUserSpoken && (Date.now() - lastUserSpeechTime > USER_INACTIVITY_TIMEOUT_MS)) {
      console.warn(`[Safety Guard] Customer inactivity timeout (25s) reached for call ${callSid || 'unknown'}. Terminating call.`);
      clearInterval(safetyInterval);
      ws.close();
      return;
    }
  }, 5000); // Check safety conditions every 5 seconds

  ws.on('close', () => {
    clearInterval(safetyInterval);
    activeCallsCount = Math.max(0, activeCallsCount - 1);
    console.log(`[WebSocket] Closed connection for call ${callSid || 'unknown'}. Active concurrent calls: ${activeCallsCount}`);
  });

  // Extract custom lead context if passed via query parameter or in-memory map
  let contextParam = url.searchParams.get('context') || url.searchParams.get('amp;context');
  let leadContext = null;
  if (contextParam) {
    try {
      leadContext = JSON.parse(decodeURIComponent(contextParam));
    } catch (e) {
      console.error('[WebSocket] Error parsing context query param:', e);
    }
  }
  if (!leadContext && callSid) {
    leadContext = activeCallContexts.get(callSid);
  }
  if (!leadContext && customerPhone) {
    const cleanPhone = customerPhone.replace(/[^\d]/g, '');
    if (cleanPhone) {
      const phoneKey = cleanPhone.slice(-10);
      leadContext = activeCallContextsByPhone.get(phoneKey);
      if (leadContext) {
        console.log(`[WebSocket] Resolved leadContext from phone key ${phoneKey} for callSid/callUuid ${callSid}`);
        if (callSid) {
          activeCallContexts.set(callSid, leadContext);
        }
      }
    }
  }

  let agentConfig = {
    name: 'Vox Assistant',
    language: 'en',
    system_prompt: 'You are a helpful voice assistant. Be concise and conversational.',
    voice_id: 'models/gemini-4-live'
  };

  // Run all Supabase/CRM lookups in parallel while simultaneously opening the Gemini Live WebSocket.
  const dbLookupPromise = Promise.all([
    (async () => {
      if ((!leadContext || !leadContext.assigned_employee_phone) && customerPhone) {
        console.log(`[WebSocket] Querying CRM database fallback for customerPhone: ${customerPhone}`);
        const crmEmployee = await lookupCrmAssignedEmployee(customerPhone);
        if (crmEmployee) {
          leadContext = { ...(leadContext || {}), ...crmEmployee };
          if (callSid) activeCallContexts.set(callSid, leadContext);
          console.log(`[WebSocket] Resolved and merged CRM employee context:`, JSON.stringify(crmEmployee));
        }
      }
    })(),
    (async () => {
      if (customerPhone) {
        const subDetails = await lookupCustomerSubscription(customerPhone);
        if (subDetails) {
          leadContext = { ...(leadContext || {}), ...subDetails };
          if (callSid) activeCallContexts.set(callSid, leadContext);
          console.log(`[WebSocket] Resolved and merged Subscription context:`, JSON.stringify(subDetails));
        }
      }
    })(),
    (async () => {
      if (!supabase) return;
      try {
        let campaignContactDetails = null;
        if (contactId && contactId !== 'direct') {
          const { data } = await supabase
            .from('campaign_contacts')
            .select('*, voice_campaigns(name)')
            .eq('id', contactId)
            .maybeSingle();
          if (data) {
            campaignContactDetails = data;
            if (data.call_sid) {
              callSid = data.call_sid;
              console.log(`[WebSocket] Resolved callSid ${callSid} from database for contactId=${contactId}`);
            }
          }
        } else if (customerPhone && !leadContext) {
          const cleanNum = customerPhone.replace(/[^\d]/g, '').slice(-10);
          if (cleanNum) {
            const { data } = await supabase
              .from('campaign_contacts')
              .select('*, voice_campaigns(name)')
              .ilike('phone_number', `%${cleanNum}%`)
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (data) {
              campaignContactDetails = data;
            }
          }
        }

        if (campaignContactDetails) {
          leadContext = {
            ...(leadContext || {}),
            name: campaignContactDetails.name || leadContext?.name,
            phone_number: campaignContactDetails.phone_number || leadContext?.phone_number,
            lead_type: campaignContactDetails.lead_type || leadContext?.lead_type || "Outbound",
            lead_source: campaignContactDetails.lead_source || leadContext?.lead_source || "Imported",
            lead_temperature: campaignContactDetails.lead_temperature || leadContext?.lead_temperature || "Cold",
            category: campaignContactDetails.category || leadContext?.category || "General Business"
          };
          console.log(`[WebSocket] Enriched leadContext with database metadata:`, JSON.stringify(leadContext));
        }
      } catch (e) {
        console.error('[WebSocket] Error resolving campaign contact details:', e);
      }
    })(),
    (async () => {
      if (!supabase || !agentId || agentId === 'default' || agentId === 'new') return;
      try {
        const { data, error } = await supabase
          .from('agents')
          .select('*')
          .eq('id', agentId)
          .single();

        if (data && !error) {
          agentConfig = data;
          console.log(`[Supabase] Loaded agent config: ${agentConfig.name}`);
        } else {
          console.error(`[Supabase] Agent config error: ${error?.message || 'Agent not found'}`);
        }
      } catch (err) {
        console.error('[Supabase] Failed to fetch agent from DB:', err);
      }
    })()
  ]);

  // Define API keys and endpoints with round-robin rotation
  const GEMINI_API_KEYS = (process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || '')
    .split(',')
    .map(key => key.trim())
    .filter(Boolean);

  if (GEMINI_API_KEYS.length === 0) {
    console.error('[Gemini] Error: GEMINI_API_KEY or GEMINI_API_KEYS is not defined.');
    ws.close(1011, 'Missing Gemini API Key');
    return;
  }

  // Rotate key round-robin
  const currentKey = GEMINI_API_KEYS[geminiKeyIndex % GEMINI_API_KEYS.length];
  geminiKeyIndex++;

  // Connect to Gemini Multimodal Live API WebSocket
  const geminiModel = 'models/gemini-4-live'; // Use Gemini 4 Live native audio model
  const geminiUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${currentKey}`;
  
  console.log(`[Gemini] Initializing bi-directional WebSocket connection (Model: ${geminiModel}, Key Index: ${(geminiKeyIndex - 1) % GEMINI_API_KEYS.length})...`);
  const geminiWs = new WebSocket(geminiUrl);

  let streamSid = pathname === '/webRTC-stream' ? 'webrtc-stream' : null;
  let transcript = [];
  let callStartTime = Date.now();
  let isSetupComplete = false;
  let isGreetingSent = false;
  let humanCallbackFlagged = false;
  let humanCallbackReason = '';
  let hasTransferred = false;
  let pendingTransferTimer = null;

  const executeCallTransfer = async (preferredTarget = '') => {
    if (hasTransferred) {
      return { success: true, message: 'Call transfer already initiated.' };
    }
    hasTransferred = true;

    let rawTarget = '';
    if (preferredTarget && !isDummyPhoneNumber(preferredTarget)) {
      rawTarget = preferredTarget;
      console.log(`[Call Transfer] Using valid targetNumber from argument: "${rawTarget}"`);
    }
    if (!rawTarget && leadContext && (leadContext.assigned_employee_phone || leadContext.assignedEmployeePhone)) {
      rawTarget = leadContext.assigned_employee_phone || leadContext.assignedEmployeePhone;
      console.log(`[Call Transfer] Using employee phone from leadContext: "${rawTarget}"`);
    }
    if (!rawTarget) {
      rawTarget = agentConfig.transfer_number || process.env.DEFAULT_HANDOVER_NUMBER || '+15555555555';
      console.log(`[Call Transfer] Using agent/default fallback number: "${rawTarget}"`);
    }

    const targetNumber = formatTransferNumber(rawTarget, agentConfig.telephone_number);
    console.log(`[Call Transfer] Initiating call transfer. Resolved Target: "${targetNumber}" (raw: "${rawTarget}"), Pathname: "${pathname}", CallSid: "${callSid}"`);

    let success = false;
    let errorMsg = '';

    try {
      if (pathname.startsWith('/vobiz-stream')) {
        const authId = process.env.VOBIZ_AUTH_ID;
        const authToken = process.env.VOBIZ_AUTH_TOKEN;
        if (!authId || !authToken) throw new Error('Vobiz credentials not configured');
        if (!callSid || callSid === 'vobiz-stream') throw new Error('Valid Call UUID not available for transfer');

        const protocol = request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
        const reqHost = request.headers.host;
        let redirectUrl = `${protocol}://${reqHost}/api/vobiz/transfer-callback?targetNumber=${encodeURIComponent(targetNumber)}`;
        if (agentConfig && agentConfig.telephone_number) {
          redirectUrl += `&callerId=${encodeURIComponent(agentConfig.telephone_number)}`;
        }
        const vobizUrl = `https://api.vobiz.ai/api/v1/Account/${authId}/Call/${callSid}/`;
        console.log(`[Vobiz Transfer] Updating call ${callSid} with aleg_url=${redirectUrl}`);

        const vobizResponse = await fetch(vobizUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Auth-ID': authId,
            'X-Auth-Token': authToken
          },
          body: JSON.stringify({
            legs: 'aleg',
            aleg_url: redirectUrl,
            aleg_method: 'POST',
            hangup_url: `${protocol}://${reqHost}/api/vobiz/events`,
            hangup_method: 'POST'
          })
        });

        if (!vobizResponse.ok) {
          const errText = await vobizResponse.text();
          throw new Error(`Vobiz API returned ${vobizResponse.status}: ${errText}`);
        }
        console.log(`[Vobiz Transfer] Call ${callSid} redirected successfully to ${targetNumber}`);
        success = true;
      } else if (pathname.startsWith('/plivo-stream')) {
        const authId = process.env.PLIVO_AUTH_ID;
        const authToken = process.env.PLIVO_AUTH_TOKEN;
        if (!authId || !authToken) throw new Error('Plivo credentials not configured');
        if (!callSid || callSid === 'plivo-stream') throw new Error('Valid Call UUID not available for Plivo transfer');

        const protocol = request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
        const reqHost = request.headers.host;
        let redirectUrl = `${protocol}://${reqHost}/api/plivo/transfer-callback?targetNumber=${encodeURIComponent(targetNumber)}`;
        if (agentConfig && agentConfig.telephone_number) {
          redirectUrl += `&callerId=${encodeURIComponent(agentConfig.telephone_number)}`;
        }
        // Wait briefly for the bot's transfer announcement audio to finish playing before redirecting
        const transferWaitStart = Date.now();
        while (typeof plivoAudioQueue !== 'undefined' && plivoAudioQueue.length > 0 && Date.now() - transferWaitStart < 1800) {
          await new Promise(r => setTimeout(r, 150));
        }
        await new Promise(r => setTimeout(r, 350));

        const plivoUrl = `https://api.plivo.com/v1/Account/${authId}/Call/${callSid}/`;
        console.log(`[Plivo Transfer] Updating call ${callSid} with aleg_url=${redirectUrl}`);

        const plivoResponse = await fetch(plivoUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': getPlivoAuthHeader(authId, authToken)
          },
          body: JSON.stringify({
            legs: 'aleg',
            aleg_url: redirectUrl,
            aleg_method: 'POST'
          })
        });

        const plivoBodyText = await plivoResponse.text();
        if (!plivoResponse.ok) {
          throw new Error(`Plivo API returned ${plivoResponse.status}: ${plivoBodyText}`);
        }
        console.log(`[Plivo Transfer] Call ${callSid} redirected successfully to ${targetNumber}. Response: ${plivoBodyText}`);
        success = true;

        // Let Plivo's aleg_url takeover close the stream naturally; clean up sockets after 2.5s if still open
        setTimeout(() => {
          try {
            flushPlivoQueue();
            if (ws.readyState === WebSocket.OPEN) ws.close(1000, 'Transferring call');
            if (geminiWs.readyState === WebSocket.OPEN) geminiWs.close(1000, 'Transferring call');
          } catch (closeErr) {
            console.error('[Plivo Transfer] Error closing stream sockets:', closeErr.message);
          }
        }, 2500);
      } else if (pathname === '/webRTC-stream') {
        ws.send(JSON.stringify({
          event: 'callTransferSimulated',
          targetNumber: targetNumber
        }));
        console.log(`[WebRTC Transfer] Simulated transfer to ${targetNumber} triggered`);
        success = true;
      } else {
        throw new Error(`Unsupported stream path for transfer: ${pathname}`);
      }
    } catch (err) {
      hasTransferred = false;
      console.error(`[Transfer Error] Failed to transfer call:`, err);
      errorMsg = err.message;
    }

    return {
      success,
      message: success ? `Call successfully transferred to ${targetNumber}` : `Failed to transfer call: ${errorMsg}`
    };
  };

  // 20ms pacer for Plivo playAudio (8kHz mu-law = 160 bytes per 20ms frame)
  const PLIVO_FRAME_BYTES = 160;
  let plivoAudioQueue = Buffer.alloc(0);
  let plivoPacerTimer = null;
  let plivoNextTickAt = 0;

  const stopPlivoPacer = () => {
    if (plivoPacerTimer) {
      clearTimeout(plivoPacerTimer);
      plivoPacerTimer = null;
    }
  };

  const flushPlivoQueue = () => {
    plivoAudioQueue = Buffer.alloc(0);
    stopPlivoPacer();
  };

  const pumpPlivoAudio = () => {
    plivoPacerTimer = null;
    if (ws.readyState !== WebSocket.OPEN || plivoAudioQueue.length === 0) {
      return;
    }

    const now = Date.now();
    if (!plivoNextTickAt) plivoNextTickAt = now;

    // Send up to 2 frames if event loop drifted slightly, to stay synchronized without flooding
    let sent = 0;
    while (plivoAudioQueue.length >= PLIVO_FRAME_BYTES && sent < 2) {
      const frame = plivoAudioQueue.subarray(0, PLIVO_FRAME_BYTES);
      plivoAudioQueue = plivoAudioQueue.subarray(PLIVO_FRAME_BYTES);
      ws.send(JSON.stringify({
        event: 'playAudio',
        media: {
          contentType: 'audio/x-mulaw',
          sampleRate: 8000,
          payload: frame.toString('base64')
        }
      }));
      plivoNextTickAt += 20;
      sent++;
    }

    // Flush trailing partial frame (<160 bytes) if no more full frames remain
    if (plivoAudioQueue.length > 0 && plivoAudioQueue.length < PLIVO_FRAME_BYTES && sent === 0) {
      const padded = Buffer.alloc(PLIVO_FRAME_BYTES, 0xff); // 0xff = mu-law silence
      plivoAudioQueue.copy(padded);
      plivoAudioQueue = Buffer.alloc(0);
      ws.send(JSON.stringify({
        event: 'playAudio',
        media: {
          contentType: 'audio/x-mulaw',
          sampleRate: 8000,
          payload: padded.toString('base64')
        }
      }));
      plivoNextTickAt += 20;
    }

    if (plivoAudioQueue.length > 0) {
      const delay = Math.max(4, plivoNextTickAt - Date.now());
      plivoPacerTimer = setTimeout(pumpPlivoAudio, delay);
    } else {
      plivoNextTickAt = 0;
    }
  };

  const enqueuePlivoAudio = (mulawBuffer) => {
    if (!mulawBuffer || mulawBuffer.length === 0) return;
    plivoAudioQueue = Buffer.concat([plivoAudioQueue, mulawBuffer]);
    if (!plivoPacerTimer) {
      plivoNextTickAt = Date.now();
      pumpPlivoAudio();
    }
  };

  ws.on('close', flushPlivoQueue);

  const triggerGreeting = () => {
    if (isGreetingSent) return;
    if (isSetupComplete && streamSid) {
      isGreetingSent = true;
      const greetingText = (leadContext && Object.keys(leadContext).length > 0)
        ? "Hello! Please initiate the outbound call by greeting the lead exactly as instructed in the CALL OPENING section."
        : "Hello! A customer has called in. Please greet them warmly using the CALL OPENING instruction for inbound calls.";
      
      const greetMessage = {
        clientContent: {
          turns: [
            {
              role: "user",
              parts: [{ text: greetingText }]
            }
          ],
          turnComplete: true
        }
      };
      geminiWs.send(JSON.stringify(greetMessage));
      console.log(`[Gemini] Sent initial greeting trigger for stream: ${streamSid} (Inbound: ${!leadContext})`);
    }
  };

  // Mark contact as answered when socket connects (meaning webhook answered or browser simulator started)
  if (supabase && contactId && contactId !== 'direct') {
    supabase
      .from('campaign_contacts')
      .update({ status: 'answered' })
      .eq('id', contactId)
      .then(({ error }) => {
        if (error) {
          console.error('[Campaign] Error updating contact answered status:', error.message);
        }
      })
      .catch((err) => {
        console.error('[Campaign] Error updating contact answered status:', err);
      });
  }

  // On Gemini WS Open: Wait for DB config if still in flight, then send Setup Session payload
  geminiWs.on('open', async () => {
    console.log('[Gemini] Connected to Live API endpoint.');
    await dbLookupPromise;
    
    const parsedTemp = Number(agentConfig.temperature);
    const silenceMs = Math.max(300, Math.min(1200, Number(agentConfig.silence_detection) || 400));
    const generationConfig = {
      responseModalities: ["AUDIO"],
      ...(Number.isFinite(parsedTemp) ? { temperature: Math.max(0, Math.min(2, parsedTemp)) } : {}),
      thinkingConfig: {
        thinkingLevel: "MINIMAL"
      },
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: agentConfig.voice_profile || "Kore"
          }
        }
      }
    };

    const setupMessage = {
      setup: {
        model: geminiModel,
        generationConfig,
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: false,
            prefixPaddingMs: 150,
            silenceDurationMs: silenceMs,
            startOfSpeechSensitivity: "START_SENSITIVITY_LOW",
            endOfSpeechSensitivity: "END_SENSITIVITY_HIGH"
          },
          activityHandling: "START_OF_ACTIVITY_INTERRUPTS"
        },
        tools: [{
          functionDeclarations: [
            {
              name: "transferCall",
              description: "Transfer the active telephone call to a human agent/representative when requested by the caller or when required by the agent's system instructions.",
              parameters: {
                type: "object",
                properties: {
                  targetNumber: {
                    type: "string",
                    description: "The phone number to transfer the call to. By default, it will be the default support agent number if not provided."
                  }
                },
                required: []
              }
            },
            {
              name: "flagHumanCallback",
              description: "Flag this caller in the dashboard as needing a human representative callback. Always invoke this when you tell the caller that a human representative or team member will call them back shortly (all non-emergency cases needing human follow-up).",
              behavior: "NON_BLOCKING",
              parameters: {
                type: "object",
                properties: {
                  reason: {
                    type: "string",
                    description: "Brief reason why the human team needs to call this caller back (e.g. 'On-call doctor slot confirmation', 'Subsidy document verification', 'Appointment follow-up')."
                  }
                },
                required: ["reason"]
              }
            },
            {
              name: "submitLeadDetails",
              description: "Submit collected details from the lead (such as budget, location, machine interest, or other requirements) immediately when they are gathered or when the call is concluding.",
              behavior: "NON_BLOCKING",
              parameters: {
                type: "object",
                properties: {
                  details: {
                    type: "object",
                    description: "Structured key-value pairs representing the collected details (e.g. { budget: '5 Lakhs', machine_interest: 'Excavator' })."
                  }
                },
                required: ["details"]
              }
            },
            {
              name: "scheduleCallback",
              description: "Schedule a callback time when the caller explicitly requests to be called back later, tomorrow, or at a specific time/date.",
              behavior: "NON_BLOCKING",
              parameters: {
                type: "object",
                properties: {
                  dateTimeISO: {
                    type: "string",
                    description: "The ISO 8601 formatted date-time string indicating when the callback should happen (e.g. '2026-07-13T15:00:00Z'). Make sure to compute relative times (like 'tomorrow at 3 PM' or 'in 2 hours') relative to the current system date-time provided in your instructions."
                  },
                  notes: {
                    type: "string",
                    description: "Any relevant reasons, details, or context for the callback request."
                  }
                },
                required: ["dateTimeISO"]
              }
            },
            {
              name: "endCall",
              description: "Terminate the call immediately. Invoke this when the user requests to hang up, when the conversation has concluded naturally and you have said goodbye, or if you reach an automated voicemail greeting / carrier recording.",
              parameters: {
                type: "object",
                properties: {
                  reason: {
                    type: "string",
                    description: "The reason for ending the call, e.g. 'completed', 'voicemail', 'user_hung_up'."
                  }
                },
                required: []
              }
            },
            {
              name: "checkSubscriptionStatus",
              description: "Check whether a customer's subscription plan is active, expired, or cancelled using their phone number or customer ID.",
              behavior: "NON_BLOCKING",
              parameters: {
                type: "object",
                properties: {
                  identifier: {
                    type: "string",
                    description: "The phone number or customer ID to check subscription status for. If omitted, the agent will check the current caller's phone number."
                  }
                },
                required: []
              }
            }
          ]
        }],
        systemInstruction: {
          parts: [
            {
              text: (() => {
                const isInbound = !contactId || contactId === 'direct';
                let systemPromptText = isInbound
                  ? (agentConfig.inbound_system_prompt || agentConfig.system_prompt || 'You are Vox, an inbound voice assistant.')
                  : (agentConfig.outbound_system_prompt || agentConfig.system_prompt || 'You are Vox, an outbound voice assistant.');
                systemPromptText = processSystemPrompt(systemPromptText, leadContext);
                
                if (leadContext) {
                  console.log(`[Gemini] Appending lead context to system prompt:`, JSON.stringify(leadContext));
                  let contextStr = '\n\n--------------------------------------------------\n';
                  contextStr += '[ACTIVE CALL LEAD CONTEXT - FOR YOUR REFERENCE ONLY]\n';
                  for (const [key, value] of Object.entries(leadContext)) {
                    const formattedKey = key
                      .split('_')
                      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
                      .join(' ');
                    contextStr += `${formattedKey}: ${value}\n`;
                  }
                  contextStr += '--------------------------------------------------\n';
                  systemPromptText += contextStr;
                }

                // Inject dynamic tone guidelines and category-specific pain points
                let dynamicInstructions = '\n\n--------------------------------------------------\n[CONVERSATIONAL DIRECTION GUIDELINES]\n';
                if (agentConfig.emotion_tone) {
                  dynamicInstructions += `- Conversational Tone Profile: Speak in a ${agentConfig.emotion_tone} voice tone. Emulate a highly ${agentConfig.emotion_tone} emotion in your pitch, speed and words.\n`;
                }
                if (leadContext && leadContext.category) {
                  dynamicInstructions += `- Category Hook: The client/lead belongs to the "${leadContext.category}" category. Modify your pitch to target their category pain points.\n`;
                }
                dynamicInstructions += '--------------------------------------------------\n';
                systemPromptText += dynamicInstructions;

                // Append current UTC system time for resolving relative date-times
                const currentUtcTime = new Date().toISOString();
                systemPromptText += `\n\n--------------------------------------------------\n[TELEPHONY SYSTEM DATE-TIME]\n- Current Date-Time (UTC): ${currentUtcTime}\n--------------------------------------------------\n`;

                return systemPromptText + '\n\nIf the user requests to speak to a human or transfer the call, invoke the `transferCall` tool. Suggest transferring if the user is frustrated or if their request is beyond your capabilities.\n\nWhen you successfully gather key information from the user (such as budget, machinery interest, or location), you MUST invoke the `submitLeadDetails` tool to record them immediately.\n\nIf the user asks whether their subscription or plan is active, or asks about their plan status, details, or expiry, invoke the `checkSubscriptionStatus` tool to verify their subscription status.\n\nIf the user requests to be called back later, tomorrow, or at a specific time/date, invoke the `scheduleCallback` tool immediately to record the timestamp.\n\nIf you reach an automated voicemail greeting, carrier operator recording, answering machine, or hear the voicemail beep, IMMEDIATELY invoke the `endCall` tool with `{ "reason": "voicemail" }` to terminate the call. Also invoke `endCall` with `{ "reason": "completed" }` if the conversation has concluded naturally and you have said goodbye.\n\nIMPORTANT: Speak at a slightly slower, calm, and conversational pace. Take brief pauses between sentences to ensure clear, natural, and friendly communication.';
              })()
            }
          ]
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {}
      }
    };
    
    geminiWs.send(JSON.stringify(setupMessage));
    console.log('[Gemini] Sent session configuration payload with transcriptions enabled.');
  });

  // Handle message response from Gemini (audio data out)
  geminiWs.on('message', async (messageData) => {
    try {
      const response = JSON.parse(messageData.toString());
      
      // Handle tool calls from Gemini
      if (response.toolCall && response.toolCall.functionCalls) {
        console.log(`[Gemini ToolCall] Received function calls:`, JSON.stringify(response.toolCall.functionCalls));
        const functionResponses = [];
        
        for (const fc of response.toolCall.functionCalls) {
          if (fc.name === 'transferCall') {
            if (pendingTransferTimer) {
              clearTimeout(pendingTransferTimer);
              pendingTransferTimer = null;
            }
            const result = await executeCallTransfer(fc.args?.targetNumber || '');
            functionResponses.push({
              name: fc.name,
              id: fc.id,
              response: {
                output: result
              }
            });
          } else if (fc.name === 'endCall') {
            console.log(`[Gemini ToolCall] endCall invoked with args:`, JSON.stringify(fc.args));
            let success = true;
            try {
              if (fc.args && fc.args.reason === 'voicemail') {
                ws.collectedLeadDetails = {
                  ...(ws.collectedLeadDetails || {}),
                  is_voicemail: true
                };
              }
            } catch (err) {
              console.error('[Gemini ToolCall] Error handling endCall:', err);
              success = false;
            }

            functionResponses.push({
              name: fc.name,
              id: fc.id,
              response: {
                output: {
                  success: success,
                  message: success ? "Call termination initiated." : "Failed to initiate call termination."
                }
              }
            });

            // Wait for any remaining queued audio to finish playing before hanging up (max 7s)
            const endRequestedAt = Date.now();
            const waitAndClose = () => {
              const queuedFrames = typeof plivoAudioQueue !== 'undefined' ? plivoAudioQueue.length : 0;
              if (queuedFrames > 0 && Date.now() - endRequestedAt < 6000) {
                setTimeout(waitAndClose, 250);
                return;
              }
              setTimeout(() => {
                if (ws.readyState === WebSocket.OPEN) {
                  console.log(`[Gemini ToolCall] Closing websocket stream to hang up call...`);
                  ws.close();
                }
              }, 1000);
            };
            setTimeout(waitAndClose, 800);
          } else if (fc.name === 'submitLeadDetails') {
            console.log(`[Gemini ToolCall] submitLeadDetails invoked with args:`, JSON.stringify(fc.args));
            let success = false;
            try {
              if (fc.args && fc.args.details) {
                ws.collectedLeadDetails = { ...(ws.collectedLeadDetails || {}), ...fc.args.details };
                if (fc.args.details.human_callback_promised === true) {
                  humanCallbackFlagged = true;
                }
                console.log(`[Gemini ToolCall] Stored lead details on WebSocket connection:`, JSON.stringify(ws.collectedLeadDetails));
                success = true;
              }
            } catch (err) {
              console.error('[Gemini ToolCall] Error handling submitLeadDetails:', err);
            }

            functionResponses.push({
              name: fc.name,
              id: fc.id,
              response: {
                output: {
                  success: success,
                  message: success ? "Lead details successfully recorded." : "Failed to record lead details."
                }
              }
            });
          } else if (fc.name === 'flagHumanCallback') {
            console.log(`[Gemini ToolCall] flagHumanCallback invoked:`, JSON.stringify(fc.args));
            humanCallbackFlagged = true;
            humanCallbackReason = (fc.args && fc.args.reason) ? String(fc.args.reason) : 'Human callback promised';
            ws.collectedLeadDetails = {
              ...(ws.collectedLeadDetails || {}),
              human_callback_promised: true,
              callback_reason: humanCallbackReason
            };
            functionResponses.push({
              name: fc.name,
              id: fc.id,
              response: {
                output: {
                  success: true,
                  message: "Caller flagged for human team callback in dashboard."
                }
              }
            });
          } else if (fc.name === 'scheduleCallback') {
            console.log(`[Gemini ToolCall] scheduleCallback invoked with args:`, JSON.stringify(fc.args));
            let success = false;
            try {
              if (fc.args && fc.args.dateTimeISO) {
                const dateTimeISO = fc.args.dateTimeISO;
                const notes = fc.args.notes || '';
                
                // Update Supabase contact status and scheduled_at if contactId is valid
                if (supabase && contactId && contactId !== 'direct') {
                  const { error } = await supabase
                    .from('campaign_contacts')
                    .update({ 
                      status: 'scheduled', 
                      scheduled_at: dateTimeISO 
                    })
                    .eq('id', contactId);
                  
                  if (error) {
                    console.error('[Gemini ToolCall] Error updating contact callback schedule:', error.message);
                  } else {
                    console.log(`[Gemini ToolCall] Successfully scheduled callback for contact ${contactId} at ${dateTimeISO}`);
                    success = true;
                  }
                } else {
                  console.log(`[Gemini ToolCall] Inbound or direct call. Attempting lookup by customerPhone: ${customerPhone}`);
                  if (supabase && customerPhone) {
                    const cleanPhone = customerPhone.replace(/[^\d]/g, '');
                    if (cleanPhone) {
                      const phoneKey = cleanPhone.slice(-10); // Match last 10 digits
                      const { data: contacts, error: searchErr } = await supabase
                        .from('campaign_contacts')
                        .select('id')
                        .ilike('phone_number', `%${phoneKey}`)
                        .limit(1);

                      if (!searchErr && contacts && contacts.length > 0) {
                        const foundContactId = contacts[0].id;
                        const { error: updateErr } = await supabase
                          .from('campaign_contacts')
                          .update({ 
                            status: 'scheduled', 
                            scheduled_at: dateTimeISO 
                          })
                          .eq('id', foundContactId);

                        if (!updateErr) {
                          console.log(`[Gemini ToolCall] Successfully scheduled callback for contact ${foundContactId} matched by phone ${customerPhone} at ${dateTimeISO}`);
                          success = true;
                        } else {
                          console.error('[Gemini ToolCall] Error updating matched contact callback schedule:', updateErr.message);
                        }
                      } else {
                        console.log(`[Gemini ToolCall] No matching contact found in database for phone ${customerPhone}.`);
                        success = true; // Still return success to Gemini
                      }
                    } else {
                      success = true;
                    }
                  } else {
                    success = true;
                  }
                }
              }
            } catch (err) {
              console.error('[Gemini ToolCall] Error handling scheduleCallback:', err);
            }

            functionResponses.push({
              name: fc.name,
              id: fc.id,
              response: {
                output: {
                  success: success,
                  message: success ? "Callback successfully scheduled." : "Failed to schedule callback."
                }
              }
            });
          } else if (fc.name === 'checkSubscriptionStatus') {
            console.log(`[Gemini ToolCall] checkSubscriptionStatus invoked with args:`, JSON.stringify(fc.args));
            let success = false;
            let subData = null;
            try {
              const targetPhone = (fc.args && fc.args.identifier) || customerPhone || '';
              subData = await lookupCustomerSubscription(targetPhone);
              if (subData) {
                success = true;
              }
            } catch (err) {
              console.error('[Gemini ToolCall] Error handling checkSubscriptionStatus:', err);
            }

            const outputMsg = subData 
              ? `Customer "${subData.customer_name}": Subscription Plan "${subData.plan_name}" is currently ${subData.subscription_status.toUpperCase()} (Is Active: ${subData.is_plan_active}). Expiry Date: ${subData.expiry_date}.` 
              : `No active subscription record found for the requested phone number or customer ID.`;

            functionResponses.push({
              name: fc.name,
              id: fc.id,
              response: {
                output: {
                  success: success,
                  subscription: subData || { is_plan_active: false, status: "not_found" },
                  message: outputMsg
                }
              }
            });
          }
        }
        
        // Send tool response back to Gemini if socket is still open
        if (geminiWs.readyState === WebSocket.OPEN) {
          const toolResponseMsg = {
            toolResponse: {
              functionResponses: functionResponses
            }
          };
          geminiWs.send(JSON.stringify(toolResponseMsg));
          console.log(`[Gemini ToolCall] Sent function response back to Gemini:`, JSON.stringify(toolResponseMsg));
        }
      }
      
      // Capture live transcription segments from Gemini
      if (response.serverContent?.inputTranscription?.text) {
        const userText = response.serverContent.inputTranscription.text;
        console.log(`[Gemini Transcript Input]: ${userText}`);
        transcript.push({ role: 'user', text: userText, timestamp: new Date() });
        hasUserSpoken = true;
        lastUserSpeechTime = Date.now();
      }

      if (response.serverContent?.outputTranscription?.text) {
        const agentText = response.serverContent.outputTranscription.text;
        console.log(`[Gemini Transcript Output]: ${agentText}`);
        lastUserSpeechTime = Date.now(); // Reset inactivity timer when agent is speaking
        
        const lastEntry = transcript[transcript.length - 1];
        if (lastEntry && lastEntry.role === 'agent') {
          const needsSpace = !lastEntry.text.endsWith(' ') && !agentText.startsWith(' ');
          lastEntry.text += (needsSpace ? ' ' : '') + agentText;
        } else {
          transcript.push({ role: 'agent', text: agentText, timestamp: new Date() });
        }

        // Fallback: if Gemini verbally announces a call transfer without emitting a toolCall, trigger transfer automatically
        const currentTurnText = (transcript[transcript.length - 1]?.text || '');
        if (
          !hasTransferred &&
          !pendingTransferTimer &&
          /कॉल\s*ट्रांसफर|ट्रांसफर\s*कर\s*(दी|रही|रहा)|transferring\s*(your\s*)?call|call\s*(has\s*been|is\s*being)\s*transferred|connecting\s*you\s*(to|with)\s*(our\s*)?(team|agent|human|representative)/i.test(currentTurnText)
        ) {
          console.log(`[Call Transfer] Detected verbal transfer announcement in transcript; scheduling fallback transfer in 1.5s...`);
          pendingTransferTimer = setTimeout(() => {
            pendingTransferTimer = null;
            executeCallTransfer('');
          }, 1500);
        }
      }

      if (response.setupComplete) {
        isSetupComplete = true;
        console.log('[Gemini] setupComplete received successfully. Now ready to receive audio.');
        triggerGreeting();
      }
      
      if (response.error) {
        console.error('[Gemini] Error response received from API:', JSON.stringify(response.error, null, 2));
      }

      // Handle barge-in / interruption: flush any queued outbound audio immediately
      if (response.serverContent?.interrupted && ws.readyState === WebSocket.OPEN) {
        console.log(`[Gemini] Barge-in detected (interrupted). Flushing outbound audio buffer for ${pathname}`);
        if (pathname === '/media-stream' && streamSid) {
          ws.send(JSON.stringify({ event: 'clear', streamSid }));
        } else if (pathname.startsWith('/plivo-stream')) {
          flushPlivoQueue();
          ws.send(JSON.stringify({ event: 'clearAudio', ...(streamSid ? { streamId: streamSid } : {}) }));
        } else if (pathname.startsWith('/vobiz-stream') && streamSid) {
          ws.send(JSON.stringify({ event: 'clearAudio', streamId: streamSid }));
        } else if (pathname === '/webRTC-stream') {
          ws.send(JSON.stringify({ event: 'clear' }));
        }
      }
      
      // Handle server content chunks (Audio output)
      if (response.serverContent && response.serverContent.modelTurn) {
        const parts = response.serverContent.modelTurn.parts || [];
        for (const part of parts) {
          if (part.inlineData && part.inlineData.data) {
            const base64Audio = part.inlineData.data;

            if (pathname === '/media-stream' && streamSid) {
              // Twilio needs 8kHz mu-law — downsample Gemini's 24kHz PCM
              const pcm24Buffer = Buffer.from(base64Audio, 'base64');
              const mulawBuffer = pcm24ToMulaw(pcm24Buffer);
              const twilioResponse = {
                event: 'media',
                streamSid: streamSid,
                media: { payload: mulawBuffer.toString('base64') }
              };
              ws.send(JSON.stringify(twilioResponse));
            } else if (pathname.startsWith('/vobiz-stream')) {
              // Vobiz needs 8kHz linear PCM (little-endian) — downsample Gemini's 24kHz PCM
              const pcm24Buffer = Buffer.from(base64Audio, 'base64');
              const pcm8Buffer = pcm24ToPcm8(pcm24Buffer);
              const vobizResponse = {
                event: 'playAudio',
                streamId: streamSid,
                media: {
                  contentType: 'audio/x-l16',
                  sampleRate: 8000,
                  payload: pcm8Buffer.toString('base64')
                }
              };
              ws.send(JSON.stringify(vobizResponse));
            } else if (pathname.startsWith('/plivo-stream')) {
              // Plivo needs 8kHz mu-law paced in steady 20ms (160-byte) frames
              const pcm24Buffer = Buffer.from(base64Audio, 'base64');
              const mulawBuffer = pcm24ToMulaw(pcm24Buffer);
              enqueuePlivoAudio(mulawBuffer);
            } else if (pathname === '/webRTC-stream') {
              // Browser WebRTC: send raw Gemini 24kHz PCM — browser plays it natively
              ws.send(JSON.stringify({
                event: 'audio',
                sampleRate: 24000,
                payload: base64Audio
              }));
            }
          }
          
          if (part.text) {
            console.log(`[Gemini Response Part Text]: ${part.text}`);
            transcript.push({ role: 'agent', text: part.text, timestamp: new Date() });
          }
        }
      }
    } catch (err) {
      console.error('[Gemini] Error parsing WebSocket message:', err);
    }
  });

  geminiWs.on('close', (code, reason) => {
    console.log(`[Gemini] Connection closed: Code=${code}, Reason=${reason.toString()}`);
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      // Truncate close reason to prevent RFC 6455 RangeError crash (must not exceed 123 bytes)
      let reasonStr = reason.toString() || 'unknown reason';
      if (reasonStr.length > 80) {
        reasonStr = reasonStr.substring(0, 80) + '...';
      }
      ws.close(1011, `Gemini disconnected: ${reasonStr}`);
    }
  });

  geminiWs.on('error', (err) => {
    console.error('[Gemini] WebSocket client error:', err);
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      // Truncate error message to prevent RFC 6455 RangeError crash (must not exceed 123 bytes)
      let errMsg = err.message || 'unknown';
      if (errMsg.length > 80) {
        errMsg = errMsg.substring(0, 80) + '...';
      }
      ws.close(1011, `Gemini API error: ${errMsg}`);
    }
  });

  // Handle incoming WebSocket messages from Client (Twilio or Browser WebRTC)
  ws.on('message', async (messageData) => {
    try {
      // Commented out high-frequency logging to prevent Railway rate limits and improve network latency
      // console.log(`[WebSocket] Message received on path ${pathname}:`, messageData.toString().substring(0, 150));
      if (pathname === '/media-stream' || pathname.startsWith('/vobiz-stream') || pathname.startsWith('/plivo-stream')) {
        const msg = JSON.parse(messageData.toString());
        
        if (!global.loggedConditionSampleCount || global.loggedConditionSampleCount < 5) {
          global.loggedConditionSampleCount = (global.loggedConditionSampleCount || 0) + 1;
          console.log(`[DEBUG] msg.event: "${msg.event}", geminiWs.readyState: ${geminiWs?.readyState}, WebSocket.OPEN: ${WebSocket.OPEN}`);
        }
        
        if (msg.event === 'start') {
          streamSid = msg.start?.streamSid || msg.start?.streamId || msg.streamId || (pathname.startsWith('/plivo-stream') ? 'plivo-stream' : 'vobiz-stream');
          global.vobizStartPayload = msg;
          console.log(`[Telephony] Call Media Stream Started. Payload:`, JSON.stringify(msg, null, 2));
          triggerGreeting();
        } else if (msg.event === 'media' && geminiWs.readyState === WebSocket.OPEN) {
          if ((!streamSid || streamSid === 'vobiz-stream' || streamSid === 'plivo-stream') && msg.streamId) {
            streamSid = msg.streamId;
            triggerGreeting();
          }
          if (!isSetupComplete) {
            // Drop packets received before setup is completed to prevent Gemini errors
            return;
          }
          const payload = msg.media?.payload;
          if (!payload) {
            console.warn('[WebSocket] Warning: Media event received but payload is missing. msg.media:', msg.media);
            return;
          }
          if (!global.loggedMediaSample) {
            global.loggedMediaSample = true;
            console.log('[WebSocket] First Media Message keys:', Object.keys(msg.media), 'payload length:', payload.length);
            console.log('[WebSocket] Associated Start Payload was:', JSON.stringify(global.vobizStartPayload || { error: 'No start payload captured' }, null, 2));
          }
          
          let base64Pcm;
          if (pathname.startsWith('/vobiz-stream')) {
            const pcm8Buffer = Buffer.from(payload, 'base64');
            // Upsample telephony 8kHz linear PCM (big-endian) to 16kHz linear PCM for Gemini API
            const pcm16Buffer = pcm8ToPcm16(pcm8Buffer);
            base64Pcm = pcm16Buffer.toString('base64');
          } else {
            // For Twilio:
            const mulawBuffer = Buffer.from(payload, 'base64');
            // Upsample telephony 8kHz mu-law to 16kHz linear PCM for Gemini API
            const pcm16Buffer = mulawToPcm16(mulawBuffer);
            base64Pcm = pcm16Buffer.toString('base64');
          }
          
          // Forward audio chunk to Gemini Realtime API
          const mediaChunk = {
            realtimeInput: {
              audio: {
                mimeType: "audio/pcm;rate=16000",
                data: base64Pcm
              }
            }
          };
          geminiWs.send(JSON.stringify(mediaChunk));
        } else if (msg.event === 'stop') {
          console.log(`[Telephony] Call Media Stream Stopped. Sid: ${streamSid}`);
          ws.close();
        }
      } else if (pathname === '/webRTC-stream') {
        const msg = JSON.parse(messageData.toString());
        
        if (msg.event === 'audio' && geminiWs.readyState === WebSocket.OPEN && isSetupComplete) {
          // Browser sends raw Int16 PCM at 16kHz — forward directly to Gemini, no mulaw conversion
          const mediaChunk = {
            realtimeInput: {
              audio: {
                mimeType: "audio/pcm;rate=16000",
                data: msg.payload
              }
            }
          };
          geminiWs.send(JSON.stringify(mediaChunk));
        } else if (msg.event === 'text' && geminiWs.readyState === WebSocket.OPEN) {
          // Store user spoken transcript if client performs speech-to-text
          transcript.push({ role: 'user', text: msg.text, timestamp: new Date() });
        }
      }
    } catch (err) {
      console.error('[WebSocket] Client message handling error:', err);
    }
  });

  // Clean up and save metrics to DB when connection closes
  ws.on('close', async () => {
    console.log(`[WebSocket] Closed: Path=${pathname}`);

    // Clean up in-memory call contexts maps to prevent memory leaks
    if (callSid) {
      activeCallContexts.delete(callSid);
    }
    if (customerPhone) {
      const cleanPhone = customerPhone.replace(/[^\d]/g, '');
      if (cleanPhone) {
        const phoneKey = cleanPhone.slice(-10);
        activeCallContextsByPhone.delete(phoneKey);
      }
    }
    
    // Close connection with Gemini
    if (geminiWs.readyState === WebSocket.OPEN || geminiWs.readyState === WebSocket.CONNECTING) {
      geminiWs.close();
    }
    
    const callDuration = Math.max(0, Math.round((Date.now() - callStartTime) / 1000));
    
    // Auto-save call logs and transcripts in Supabase
    if (supabase && agentId && agentId !== 'default' && agentId !== 'new') {
      try {
        console.log(`[Supabase] Writing call log payload to database (Duration: ${callDuration}s)...`);
        
        const transcriptString = transcript.map(t => `[${t.role.toUpperCase()}]: ${t.text}`).join('\n') || 'No voice transcripts captured.';
        
        let fromPhone = pathname === '/media-stream' ? 'Twilio SIP' : (pathname.startsWith('/plivo-stream') ? 'Plivo VoiceXML' : (pathname.startsWith('/vobiz-stream') ? 'Vobiz VoiceXML' : 'WebRTC Widget Client'));
        if (contactId && contactId !== 'direct') {
          fromPhone = pathname.startsWith('/plivo-stream') ? 'Plivo Outbound' : (pathname.startsWith('/vobiz-stream') ? 'Vobiz Outbound' : 'WebRTC Outbound Simulator');
        }

        // Retrieve current wallet balance
        let currentWalletBalance = 0;
        const { data: orgData, error: orgErr } = await supabase
          .from('voice_organizations')
          .select('wallet_balance')
          .eq('id', agentConfig.organization_id)
          .maybeSingle();
        
        if (!orgErr && orgData) {
          currentWalletBalance = Number(orgData.wallet_balance) || 0;
        } else if (orgErr) {
          console.error('[Supabase] Error fetching wallet balance for deduction:', orgErr.message);
        }

        const RATE_PER_MINUTE = 3.5; // ₹3.5/min
        const RATE_PER_SECOND = RATE_PER_MINUTE / 60;
        const calculatedCost = callDuration * RATE_PER_SECOND;
        const finalCost = Number(calculatedCost.toFixed(4));
        
        // Deduct balance
        const newBalance = Number((currentWalletBalance - finalCost).toFixed(4));
        
        // Update wallet balance in organizations table
        const { error: balanceUpdateErr } = await supabase
          .from('voice_organizations')
          .update({ wallet_balance: newBalance })
          .eq('id', agentConfig.organization_id);

        if (balanceUpdateErr) {
          console.error('[Supabase] Error updating wallet balance:', balanceUpdateErr.message);
        } else {
          console.log(`[Supabase] Deducted ₹${finalCost} from Org ${agentConfig.organization_id}. Old Balance: ₹${currentWalletBalance}, New Balance: ₹${newBalance}`);
        }

        let logFromPhone = fromPhone;
        let logToPhone = agentConfig.name;
        
        if (fromPhone === 'Vobiz VoiceXML' || fromPhone === 'Plivo VoiceXML') {
          logFromPhone = customerPhone || fromPhone;
        } else if (fromPhone === 'Vobiz Outbound' || fromPhone === 'Plivo Outbound') {
          logToPhone = customerPhone || fromPhone;
        }

        const debugLogs = callSid ? (callDebugLogs.get(callSid) || []) : [];
        if (callSid) {
          callDebugLogs.delete(callSid);
        }
        const finalTranscript = transcriptString + (debugLogs.length > 0 ? `\n\n[RECORDING DEBUG]\n${debugLogs.join('\n')}` : '');

        // Compile all known lead details (merging initial leadContext and any details collected during the call)
        let parsedLeadContext = {};
        if (leadContext) {
          if (typeof leadContext === 'string') {
            try {
              parsedLeadContext = JSON.parse(leadContext);
            } catch (e) {
              console.error('[WebSocket] Failed to parse leadContext string:', e.message);
              parsedLeadContext = { rawContext: leadContext };
            }
          } else if (typeof leadContext === 'object') {
            parsedLeadContext = leadContext;
          }
        }

        let parsedCollectedDetails = {};
        if (ws.collectedLeadDetails) {
          if (typeof ws.collectedLeadDetails === 'string') {
            try {
              parsedCollectedDetails = JSON.parse(ws.collectedLeadDetails);
            } catch (e) {
              console.error('[WebSocket] Failed to parse collectedLeadDetails string:', e.message);
              parsedCollectedDetails = { rawCollected: ws.collectedLeadDetails };
            }
          } else if (typeof ws.collectedLeadDetails === 'object') {
            parsedCollectedDetails = ws.collectedLeadDetails;
          }
        }

        let mergedLeadDetails = {
          ...parsedLeadContext,
          ...parsedCollectedDetails
        };

        // Extract structured lead details from the transcript using Gemini Flash
        if (transcriptString) {
          console.log('[Gemini Extractor] Extracting lead and voicemail status from transcript...');
          try {
            const extracted = await extractLeadDetailsFromTranscript(transcriptString, GEMINI_API_KEYS, agentConfig);
            if (extracted && Object.keys(extracted).length > 0) {
              console.log('[Gemini Extractor] Extracted details:', JSON.stringify(extracted));
              mergedLeadDetails = { ...extracted, ...mergedLeadDetails }; // preserve live tool-call overrides if any
            }
          } catch (e) {
            console.error('[Gemini Extractor] Fallback extraction failed:', e.message);
          }
        }

        // Filter out internal system keys to present a clean table
        const displayLeadDetails = {};
        for (const [k, v] of Object.entries(mergedLeadDetails)) {
          const lk = k.toLowerCase();
          if (
            lk.includes('id') || 
            lk.includes('created') || 
            lk.includes('updated') || 
            lk.includes('phone') || 
            lk.includes('employee') || 
            lk.includes('url')
          ) {
            continue;
          }
          displayLeadDetails[k] = v;
        }

        const callbackPromised =
          humanCallbackFlagged ||
          mergedLeadDetails.human_callback_promised === true ||
          String(mergedLeadDetails.human_callback_promised).toLowerCase() === 'true';

        if (callbackPromised) {
          displayLeadDetails.human_callback_promised = true;
          displayLeadDetails.callback_resolved = false;
          if (humanCallbackReason && !displayLeadDetails.callback_reason) {
            displayLeadDetails.callback_reason = humanCallbackReason;
          }
        }

        const isVoicemail = !!mergedLeadDetails.is_voicemail || String(mergedLeadDetails.is_voicemail).toLowerCase() === 'true';
        const finalStatus = isVoicemail ? 'voicemail' : 'completed';

        const finalRecordingUrl = callSid ? (pendingCallRecordings.get(callSid) || null) : null;
        if (finalRecordingUrl && callSid) {
          console.log(`[Supabase] Found pending recording URL for callSid ${callSid}: ${finalRecordingUrl}`);
          pendingCallRecordings.delete(callSid);
        }

        const { error } = await supabase
          .from('call_logs')
          .insert({
            organization_id: agentConfig.organization_id,
            agent_id: agentConfig.id,
            from_phone_number: logFromPhone,
            to_phone_number: logToPhone,
            duration_seconds: callDuration,
            status: finalStatus,
            transcript: finalTranscript,
            cost: finalCost,
            call_sid: callSid || null,
            recording_url: finalRecordingUrl,
            lead_details: Object.keys(displayLeadDetails).length > 0 ? displayLeadDetails : null
          });

        // Fallback: if Plivo recording webhook hasn't arrived yet, poll Plivo Recording API once after 4s
        if (!finalRecordingUrl && callSid && pathname.startsWith('/plivo-stream')) {
          const plivoAuthId = process.env.PLIVO_AUTH_ID;
          const plivoAuthToken = process.env.PLIVO_AUTH_TOKEN;
          if (plivoAuthId && plivoAuthToken) {
            setTimeout(async () => {
              try {
                const cachedAfterWait = pendingCallRecordings.get(callSid);
                if (cachedAfterWait) {
                  pendingCallRecordings.delete(callSid);
                  await supabase.from('call_logs').update({ recording_url: cachedAfterWait }).eq('call_sid', callSid);
                  return;
                }
                const recRes = await fetch(`https://api.plivo.com/v1/Account/${plivoAuthId}/Recording/?call_uuid=${encodeURIComponent(callSid)}`, {
                  headers: { Authorization: getPlivoAuthHeader(plivoAuthId, plivoAuthToken) }
                });
                if (recRes.ok) {
                  const recData = await recRes.json();
                  const recUrl = recData?.objects?.[0]?.recording_url;
                  if (recUrl) {
                    await supabase.from('call_logs').update({ recording_url: recUrl }).eq('call_sid', callSid);
                    console.log(`[Plivo Recording Fallback] Backfilled recording_url for ${callSid}`);
                  }
                }
              } catch (e) {
                console.error('[Plivo Recording Fallback] Error:', e.message);
              }
            }, 4000);
          }
        }
          
        if (error) {
          console.error('[Supabase] Error writing call log:', error.message);
        } else {
          console.log('[Supabase] Call log transaction written successfully.');

          // Sync voice call lead into universal public.leads CRM
          syncVoiceLeadToCrm(agentConfig, customerPhone, displayLeadDetails, callDuration, finalStatus).catch(crmErr => {
            console.error('[Lead CRM] Async sync error:', crmErr.message);
          });

          // Trigger Google Sheets Webhook Sync
          triggerGoogleSheetsSync(agentConfig.organization_id, {
            call_id: callSid || null,
            from_phone_number: logFromPhone,
            to_phone_number: logToPhone,
            duration_seconds: callDuration,
            cost: finalCost,
            status: finalStatus,
            transcript: finalTranscript,
            lead_details: displayLeadDetails,
            lead_type: leadContext?.lead_type || "Outbound",
            lead_source: leadContext?.lead_source || "Imported",
            lead_temperature: leadContext?.lead_temperature || "Cold",
            category: leadContext?.category || "General Business"
          }).catch(syncErr => {
            console.error('[Google Sheets Sync] Async webhook sync error:', syncErr.message);
          });
          
          console.log('[Email Automation] Triggering email dispatch for completed call...');
          sendLeadDetailsEmail(agentConfig, displayLeadDetails, {
            customerPhone: customerPhone || 'Unknown',
            durationSeconds: callDuration,
            callSid: callSid,
            transcript: finalTranscript
          }).catch(emailErr => {
            console.error('[Email Automation] Async email error:', emailErr);
          });
          
          // Increment organization's usage metrics in the database
          const { error: usageErr } = await supabase
            .from('usage_records')
            .insert({
              organization_id: agentConfig.organization_id,
              metric: 'call_minutes',
              amount: Math.ceil(callDuration / 60)
            });
            
          if (usageErr) {
            console.error('[Supabase] Error incrementing usage:', usageErr.message);
          }
        }

        // Update campaign contact status to completed/voicemail if this was a campaign call
        if (contactId && contactId !== 'direct') {
          console.log(`[Campaign] Updating contact ${contactId} status to ${finalStatus}`);
          const { error: updateErr } = await supabase
            .from('campaign_contacts')
            .update({
              status: finalStatus,
              duration_seconds: callDuration,
              call_sid: streamSid || 'simulated-sid'
            })
            .eq('id', contactId);

          if (updateErr) {
            console.error('[Campaign] Error updating campaign contact:', updateErr.message);
          }
        }
      } catch (err) {
        console.error('[Supabase] DB logging crash:', err);
      }
    }
  });
});

// Run server
server.listen(PORT, () => {
  console.log(`===========================================================`);
  console.log(` VoxAura.AI Voice Gateway Server running on port ${PORT}`);
  console.log(` WebRTC Stream Path: ws://localhost:${PORT}/webRTC-stream`);
  console.log(` Twilio Stream Path: ws://localhost:${PORT}/media-stream`);
  console.log(`===========================================================`);
});
