'use strict'

import type { IncomingMessage, ServerResponse } from 'http'
import authRoutes = require('./routes/auth')
import galleryRoutes = require('./routes/gallery')
import configRoutes = require('./routes/config')
import agentRoutes = require('./routes/agent')
import settingsRoutes = require('./routes/settings')
import aiModelApiRoutes = require('./routes/ai-model-api')
import botRoutes = require('./routes/bot')
import deployRoutes = require('./routes/deploy')
import resourceRoutes = require('./routes/resource')
import participationRoutes = require('./routes/participation')
import protocolRoutes = require('./routes/protocol')
import jmAllowlistRoutes = require('./routes/jm-allowlist')
import messageTraceRoutes = require('./routes/message-trace')
import mobileRoutes = require('./routes/mobile')

type HttpRequest = IncomingMessage
type HttpResponse = ServerResponse
type RouteHandler = (req: HttpRequest, res: HttpResponse, pathname: string, url: URL) => unknown
type RegexRouteHandler = (req: HttpRequest, res: HttpResponse, match: RegExpMatchArray, pathname: string, url: URL) => unknown

// --- 路由注册 --- //

interface PrefixRoute {
  prefix: string
  method: string
  handler: RouteHandler
}

interface RegexRoute {
  pattern: RegExp
  method: string
  handler: RegexRouteHandler
}

interface RouteModule {
  routes: Record<string, RouteHandler>
  prefixRoutes?: PrefixRoute[]
  regexRoutes?: RegexRoute[]
}

const modules: RouteModule[] = [
  galleryRoutes, authRoutes, configRoutes, agentRoutes, settingsRoutes, aiModelApiRoutes,
  botRoutes, deployRoutes, resourceRoutes, participationRoutes, protocolRoutes,
  jmAllowlistRoutes, messageTraceRoutes, mobileRoutes,
]

const exactRoutes = new Map<string, RouteHandler>()
const prefixRoutes: PrefixRoute[] = []
const regexRoutes: RegexRoute[] = []

for (const mod of modules) {
  for (const [key, handler] of Object.entries(mod.routes)) {
    // 同名路由曾导致用量查询被静默覆盖，注册时直接指出冲突。
    if (exactRoutes.has(key)) throw new Error('Dashboard 路由重复注册 ' + key)
    exactRoutes.set(key, handler)
  }
  if (mod.prefixRoutes) prefixRoutes.push(...mod.prefixRoutes)
  if (mod.regexRoutes) regexRoutes.push(...mod.regexRoutes)
}

// --- 鉴权与分发 --- //

const preAuthKeys = new Set([
  'GET /dashboard/api/auth/session',
  'POST /dashboard/api/login',
  'POST /dashboard/api/auth/reset-password',
  'GET /dashboard/api/mobile/info',
  'POST /dashboard/api/mobile/pairing-info',
  'POST /dashboard/api/mobile/pair',
  'POST /dashboard/api/mobile/migrate',
  'POST /dashboard/api/mobile/challenge',
  'POST /dashboard/api/mobile/authenticate',
])

// Dispatches an HTTP request to exact, prefix, or regex route handlers.
function dispatch(req: HttpRequest, res: HttpResponse, pathname: string, url: URL): boolean {
  const method = req.method
  const key = method + ' ' + pathname

  const handler = exactRoutes.get(key)
  // 只有已注册的公开入口可以跳过统一鉴权。
  const isPublic = handler && preAuthKeys.has(key)
  if (!isPublic && !authRoutes.authMiddleware(req, res, pathname)) return true
  if (handler) { handler(req, res, pathname, url); return true }

  for (const pfx of prefixRoutes) {
    if (pfx.method !== method) continue
    if (pathname.startsWith(pfx.prefix)) { pfx.handler(req, res, pathname, url); return true }
  }

  for (const route of regexRoutes) {
    if (method !== route.method) continue
    const match = pathname.match(route.pattern)
    if (match) { route.handler(req, res, match, pathname, url); return true }
  }

  return false
}

export = { dispatch, exactRoutes, prefixRoutes, regexRoutes }
