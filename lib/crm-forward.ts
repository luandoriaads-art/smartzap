/**
 * CRM Forward — SmartZap → NossoCRM
 *
 * Encaminha eventos de mensagens WhatsApp recebidas pelo SmartZap
 * para o webhook do CRM (NossoCRM), permitindo que todas as
 * mensagens sejam armazenadas no banco do CRM.
 *
 * Configuração (variáveis de ambiente do SmartZap):
 *   CRM_WEBHOOK_URL    — URL do webhook do CRM (ex: https://meu-crm.vercel.app/api/webhooks/smartzap)
 *   CRM_WEBHOOK_SECRET — Segredo compartilhado para assinar o payload (HMAC-SHA256)
 *
 * O webhook é disparado de forma best-effort (erros não bloqueam o fluxo principal).
 */

import { createHmac } from 'node:crypto'

export interface CRMInboundMessagePayload {
  event: 'message.received'
  messageId: string
  from: string
  contactName?: string
  type: string
  text?: string
  mediaUrl?: string | null
  mediaMimeType?: string | null
  timestamp?: string
  conversationId?: string
  phoneNumberId?: string
}

export interface CRMStatusUpdatePayload {
  event: 'message.status'
  messageId: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  timestamp?: string
  errorMessage?: string
}

export type CRMWebhookPayload = CRMInboundMessagePayload | CRMStatusUpdatePayload

// ---------------------------------------------------------------------------
// Configuração
// ---------------------------------------------------------------------------

function getCRMConfig(): { webhookUrl: string; webhookSecret: string } | null {
  const webhookUrl = (process.env.CRM_WEBHOOK_URL || '').trim()
  const webhookSecret = (process.env.CRM_WEBHOOK_SECRET || '').trim()

  if (!webhookUrl) return null

  return { webhookUrl, webhookSecret }
}

// ---------------------------------------------------------------------------
// Assinatura HMAC-SHA256
// ---------------------------------------------------------------------------

function signPayload(body: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`
}

// ---------------------------------------------------------------------------
// Encaminhamento
// ---------------------------------------------------------------------------

/**
 * Encaminha um evento para o webhook do CRM.
 * Best-effort: erros são logados, nunca propagados.
 * Timeout: 5 segundos.
 */
export async function forwardToCRM(payload: CRMWebhookPayload): Promise<void> {
  const config = getCRMConfig()
  if (!config) return

  const body = JSON.stringify(payload)

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'SmartZap/1.0 CRM-Integration',
  }

  if (config.webhookSecret) {
    headers['x-smartzap-signature'] = signPayload(body, config.webhookSecret)
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 5_000)

  try {
    const response = await fetch(config.webhookUrl, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    })

    if (!response.ok) {
      console.warn(
        `[CRM Forward] Webhook respondeu com ${response.status} para evento ${payload.event}`
      )
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes('abort') || msg.includes('timeout')) {
      console.warn(`[CRM Forward] Timeout ao encaminhar evento ${payload.event} para CRM`)
    } else {
      console.warn(`[CRM Forward] Erro ao encaminhar para CRM: ${msg}`)
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * Encaminha uma mensagem inbound para o CRM.
 */
export async function forwardInboundMessageToCRM(input: {
  messageId: string
  from: string
  contactName?: string
  type: string
  text?: string
  mediaUrl?: string | null
  mediaMimeType?: string | null
  timestamp?: string
  conversationId?: string
  phoneNumberId?: string
}): Promise<void> {
  await forwardToCRM({
    event: 'message.received',
    messageId: input.messageId,
    from: input.from,
    contactName: input.contactName,
    type: input.type,
    text: input.text,
    mediaUrl: input.mediaUrl,
    mediaMimeType: input.mediaMimeType,
    timestamp: input.timestamp,
    conversationId: input.conversationId,
    phoneNumberId: input.phoneNumberId,
  })
}

/**
 * Encaminha atualização de status de entrega para o CRM.
 */
export async function forwardStatusUpdateToCRM(input: {
  messageId: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  timestamp?: string
  errorMessage?: string
}): Promise<void> {
  await forwardToCRM({
    event: 'message.status',
    messageId: input.messageId,
    status: input.status,
    timestamp: input.timestamp,
    errorMessage: input.errorMessage,
  })
}
