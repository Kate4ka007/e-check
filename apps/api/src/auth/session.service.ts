import { Inject, Injectable } from '@nestjs/common'
import jwt from 'jsonwebtoken'
import { randomUUID } from 'node:crypto'
import { ENV } from '../config/config.module'
import type { Env } from '../config/env.schema'
import { PrismaService } from '../prisma/prisma.service'
import { RateLimitService } from './rate-limit.service'

@Injectable()
export class SessionService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly tokens: RateLimitService,
  ) {}

  createAccessToken(userId: string, email: string): string {
    return jwt.sign({ sub: userId, email }, this.env.JWT_ACCESS_SECRET, {
      expiresIn: Math.floor(this.env.jwtAccessTtlMs / 1000),
    })
  }

  verifyAccessToken(token: string): { userId: string; email: string } {
    const payload = jwt.verify(token, this.env.JWT_ACCESS_SECRET) as jwt.JwtPayload
    if (!payload.sub || typeof payload.sub !== 'string') {
      throw new Error('INVALID_TOKEN')
    }
    return { userId: payload.sub, email: String(payload.email ?? '') }
  }

  async createSession(userId: string, userAgent?: string, ipHash?: string) {
    const refreshToken = this.tokens.generateRefreshToken()
    const tokenHash = this.tokens.hashToken(refreshToken)
    const family = randomUUID()

    await this.prisma.session.create({
      data: {
        userId,
        tokenHash,
        family,
        userAgent,
        ipHash,
        expiresAt: new Date(Date.now() + this.env.refreshTtlMs),
      },
    })

    return refreshToken
  }

  async rotateSession(refreshToken: string, userAgent?: string, ipHash?: string) {
    const tokenHash = this.tokens.hashToken(refreshToken)
    const now = new Date()

    const outcome = await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({ where: { tokenHash } })

      if (!session) {
        return { ok: false as const, error: 'AUTH_SESSION_EXPIRED' as const }
      }

      if (session.revokedAt) {
        return {
          ok: false as const,
          error: 'AUTH_SESSION_REVOKED' as const,
          family: session.family,
        }
      }

      if (session.expiresAt <= now) {
        return { ok: false as const, error: 'AUTH_SESSION_EXPIRED' as const }
      }

      const updated = await tx.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: now },
      })

      if (updated.count === 0) {
        return {
          ok: false as const,
          error: 'AUTH_SESSION_REVOKED' as const,
          family: session.family,
        }
      }

      const nextRefreshToken = this.tokens.generateRefreshToken()
      const nextHash = this.tokens.hashToken(nextRefreshToken)

      await tx.session.create({
        data: {
          userId: session.userId,
          tokenHash: nextHash,
          family: session.family,
          rotatedFrom: session.id,
          userAgent,
          ipHash,
          expiresAt: new Date(Date.now() + this.env.refreshTtlMs),
        },
      })

      return { ok: true as const, userId: session.userId, refreshToken: nextRefreshToken }
    })

    if (!outcome.ok) {
      if (outcome.error === 'AUTH_SESSION_REVOKED') {
        await this.prisma.session.updateMany({
          where: { family: outcome.family, revokedAt: null },
          data: { revokedAt: now },
        })
      }
      throw new Error(outcome.error)
    }

    return { userId: outcome.userId, refreshToken: outcome.refreshToken }
  }

  async revokeByRefreshToken(refreshToken: string) {
    const tokenHash = this.tokens.hashToken(refreshToken)
    await this.prisma.session.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  }
}
