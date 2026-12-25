import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';

export interface AuthUser {
    id: string;
    userId: string;
    email?: string;
}

export interface AuthRequest extends Request {
    user?: AuthUser;
}

let warnedMissingSecret = false;

function getJwtSecret(): string {
    const secret = process.env.JWT_SECRET;
    if (secret) {
        return secret;
    }

    if (process.env.NODE_ENV === 'production') {
        throw new Error('JWT_SECRET environment variable is required in production');
    }

    if (!warnedMissingSecret) {
        warnedMissingSecret = true;
        console.warn('[Auth] JWT_SECRET is not set. Using dev-only fallback secret.');
    }

    return 'dev-only-jwt-secret';
}

function extractBearerToken(authHeader?: string): string | null {
    if (!authHeader) return null;
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
}

function normalizeUserPayload(decoded: string | jwt.JwtPayload): AuthUser | null {
    if (typeof decoded !== 'object' || decoded === null) {
        return null;
    }
    const payload = decoded as { userId?: string; id?: string; email?: string };
    const normalizedId = payload.userId || payload.id;
    if (!normalizedId || typeof normalizedId !== 'string') {
        return null;
    }
    return {
        id: normalizedId,
        userId: normalizedId,
        email: payload.email,
    };
}

export const verifyToken = (
    req: AuthRequest,
    res: Response,
    next: NextFunction
) => {
    const token = extractBearerToken(req.headers.authorization);

    if (!token) {
        return res.status(401).json({ error: 'No token provided' });
    }

    let secret: string;
    try {
        secret = getJwtSecret();
    } catch (error) {
        console.error('[Auth] Configuration error:', error);
        return res.status(500).json({ error: 'Authentication service misconfigured' });
    }

    try {
        const decoded = jwt.verify(token, secret);
        const user = normalizeUserPayload(decoded);
        if (!user) {
            return res.status(401).json({ error: 'Invalid token payload' });
        }

        req.user = user;
        next();
    } catch {
        res.status(401).json({ error: 'Invalid token' });
    }
};

export const optionalAuth = (
    req: AuthRequest,
    res: Response,
    next: NextFunction
) => {
    try {
        const token = extractBearerToken(req.headers.authorization);

        if (token) {
            const secret = getJwtSecret();
            const decoded = jwt.verify(token, secret);
            const user = normalizeUserPayload(decoded);
            if (user) {
                req.user = user;
            }
        }

        next();
    } catch {
        next();
    }
};
