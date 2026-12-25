import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { MOCK_USER_LIBRARY } from '../data/MockContent.js';

// Helper to check DB status
const isDbConnected = () => mongoose.connection.readyState === 1;

// Helper to safely extract authenticated user ID
const getUserId = (req: Request): string | null => {
    const user = (req as any).user;
    return user?.id ?? user?.userId ?? null;
};

export const addToLibrary = async (req: Request, res: Response) => {
    try {
        const { contentId } = req.body ?? {};
        if (!contentId) {
            return res.status(400).json({ error: 'contentId is required' });
        }

        if (!isDbConnected()) {
            // Mock success
            return res.json({ message: 'Added to library (Mock)', library: [...MOCK_USER_LIBRARY.watchlist, contentId] });
        }

        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const user = await (User as any).findById(userId);
        if (!user) return res.status(404).json({ error: 'User not found' });

        if (!user.library.includes(contentId)) {
            user.library.push(contentId);
            await user.save();
        }

        res.json({ message: 'Added to library', library: user.library });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const removeFromLibrary = async (req: Request, res: Response) => {
    try {
        const { contentId } = req.body ?? {};
        if (!contentId) {
            return res.status(400).json({ error: 'contentId is required' });
        }

        if (!isDbConnected()) {
            return res.json({ message: 'Removed from library (Mock)', library: MOCK_USER_LIBRARY.watchlist });
        }

        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const user = await (User as any).findById(userId);
        if (!user) return res.status(404).json({ error: 'User not found' });

        user.library = user.library.filter((id: any) => id.toString() !== contentId);
        await user.save();

        res.json({ message: 'Removed from library', library: user.library });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const getLibrary = async (req: Request, res: Response) => {
    try {
        if (!isDbConnected()) {
            return res.json(MOCK_USER_LIBRARY.watchlist);
        }

        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const user = await (User as any).findById(userId).populate('library');
        if (!user) return res.status(404).json({ error: 'User not found' });

        res.json(user.library);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const updatePreferences = async (req: Request, res: Response) => {
    try {
        if (!isDbConnected()) {
            return res.json(req.body.preferences);
        }

        const { preferences } = req.body;
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const user = await (User as any).findByIdAndUpdate(userId, { preferences }, { new: true });
        res.json(user?.preferences);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const getSyncState = async (req: Request, res: Response) => {
    try {
        if (!isDbConnected()) {
            return res.json({});
        }

        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const user = await (User as any).findById(userId).select('appState');
        if (!user) return res.status(404).json({ error: 'User not found' });

        res.json(user.appState || {});
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const updateSyncState = async (req: Request, res: Response) => {
    try {
        if (!isDbConnected()) {
            return res.json({ success: true, mock: true });
        }

        const { appState } = req.body;
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const user = await (User as any).findByIdAndUpdate(userId, { appState }, { new: true });
        if (!user) return res.status(404).json({ error: 'User not found' });

        res.json({ success: true, updated: true });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};
