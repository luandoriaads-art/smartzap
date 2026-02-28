/**
 * CRM Integration API — SmartZap
 *
 * Gerencia a configuração da integração com o CRM (NossoCRM).
 *
 * GET  /api/integrations/crm — retorna configuração atual (sem expor secrets)
 * PUT  /api/integrations/crm — atualiza configuração (URL + segredo)
 * POST /api/integrations/crm/test — testa conectividade com o webhook do CRM
 */

import { NextRequest, NextResponse } from 'next/server'
import { settingsDb } from '@/lib/supabase-db'
import { forwardToCRM } from '@/lib/crm-forward'

export const dynamic = 'force-dynamic'

const CRM_CONFIG_KEY = 'crm_integration_config'

interface CRMConfig {
  webhookUrl: string
  webhookSecret: string
  enabled: boolean
  updatedAt: string
}

// ---------------------------------------------------------------------------
// GET — configuração atual
// ---------------------------------------------------------------------------

export async function GET() {
  try {
    const raw = await settingsDb.get(CRM_CONFIG_KEY)
    if (!raw) {
      return NextResponse.json({
        configured: false,
        enabled: false,
        webhookUrl: null,
        webhookSecretConfigured: false,
      })
    }

    const config: CRMConfig = JSON.parse(raw)
    return NextResponse.json({
      configured: true,
      enabled: config.enabled ?? true,
      webhookUrl: config.webhookUrl || null,
      // Nunca expõe o secret — só informa se está configurado
      webhookSecretConfigured: !!config.webhookSecret,
      updatedAt: config.updatedAt,
    })
  } catch {
    return NextResponse.json({ error: 'Erro ao ler configuração' }, { status: 500 })
  }
}

// ---------------------------------------------------------------------------
// PUT — atualiza configuração
// ---------------------------------------------------------------------------

export async function PUT(request: NextRequest) {
  let body: { webhookUrl?: string; webhookSecret?: string; enabled?: boolean }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
  }

  if (body.webhookUrl !== undefined) {
    try {
      new URL(body.webhookUrl)
    } catch {
      return NextResponse.json({ error: 'webhookUrl deve ser uma URL válida' }, { status: 422 })
    }
  }

  // Lê config atual para merge
  let current: Partial<CRMConfig> = {}
  try {
    const raw = await settingsDb.get(CRM_CONFIG_KEY)
    if (raw) current = JSON.parse(raw)
  } catch {}

  const updated: CRMConfig = {
    webhookUrl: body.webhookUrl ?? current.webhookUrl ?? '',
    webhookSecret: body.webhookSecret ?? current.webhookSecret ?? '',
    enabled: body.enabled ?? current.enabled ?? true,
    updatedAt: new Date().toISOString(),
  }

  try {
    await settingsDb.set(CRM_CONFIG_KEY, JSON.stringify(updated))
    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: 'Erro ao salvar configuração' }, { status: 500 })
  }
}

// ---------------------------------------------------------------------------
// POST — teste de conectividade
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const url = new URL(request.url)
  if (!url.pathname.endsWith('/test')) {
    return NextResponse.json({ error: 'Use PUT para atualizar' }, { status: 405 })
  }

  try {
    const raw = await settingsDb.get(CRM_CONFIG_KEY)
    if (!raw) {
      return NextResponse.json({ success: false, error: 'CRM não configurado' }, { status: 503 })
    }
    const config: CRMConfig = JSON.parse(raw)
    if (!config.webhookUrl) {
      return NextResponse.json({ success: false, error: 'webhookUrl não configurado' }, { status: 503 })
    }

    // Envia um ping de teste (evento de health check)
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 5_000)

    try {
      const response = await fetch(config.webhookUrl.replace(/\/$/, ''), {
        method: 'GET',
        signal: controller.signal,
      })
      clearTimeout(timeoutId)

      return NextResponse.json({
        success: response.ok,
        status: response.status,
        message: response.ok ? 'CRM webhook acessível' : `CRM respondeu com ${response.status}`,
      })
    } catch (err) {
      clearTimeout(timeoutId)
      return NextResponse.json({
        success: false,
        error: err instanceof Error ? err.message : 'Falha de conexão',
      })
    }
  } catch {
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 })
  }
}
