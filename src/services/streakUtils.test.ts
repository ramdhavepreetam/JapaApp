import { describe, it, expect } from 'vitest';
import { calculateStreak, isChantedToday, buildStreakData, getYesterdayDate } from './streakUtils';
import { getTodayDate } from '../lib/storage';
import { UserStats } from '../types/profile';

const getDaysAgoLocal = (days: number): string => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('streakUtils', () => {

    describe('calculateStreak', () => {

        it('should return current streak when lastChantDate is today', () => {
            expect(calculateStreak(getTodayDate(), 5)).toBe(5);
        });

        it('should return at least 1 when lastChantDate is today and currentStreak is 0', () => {
            expect(calculateStreak(getTodayDate(), 0)).toBe(1);
        });

        it('should increment streak when lastChantDate is yesterday', () => {
            expect(calculateStreak(getYesterdayDate(), 5)).toBe(6);
        });

        it('should reset streak to 1 when lastChantDate is older than yesterday', () => {
            expect(calculateStreak(getDaysAgoLocal(2), 5)).toBe(1);
        });

        it('should return 1 when lastChantDate is null', () => {
            expect(calculateStreak(null, 0)).toBe(1);
        });
    });

    describe('isChantedToday', () => {
        it('should return true if lastChantDate is today', () => {
            expect(isChantedToday(getTodayDate())).toBe(true);
        });

        it('should return false if lastChantDate is yesterday', () => {
            expect(isChantedToday(getYesterdayDate())).toBe(false);
        });

        it('should return false if lastChantDate is null', () => {
            expect(isChantedToday(null)).toBe(false);
        });
    });

    describe('buildStreakData', () => {
        it('should build correct StreakData from UserStats', () => {
            const todayStr = getTodayDate();
            const stats: UserStats = {
                totalMalas: 10,
                totalMantras: 1080,
                streakDays: 5,
                longestStreak: 10,
                lastChantDate: todayStr
            };

            const streakData = buildStreakData(stats);

            expect(streakData.currentStreak).toBe(5);
            expect(streakData.longestStreak).toBe(10);
            expect(streakData.lastChantDate).toBe(todayStr);
            expect(streakData.isChantedToday).toBe(true);
        });

        it('should report 0 currentStreak when streak has expired', () => {
            const stats: UserStats = {
                totalMalas: 10,
                totalMantras: 1080,
                streakDays: 5,
                longestStreak: 10,
                lastChantDate: getDaysAgoLocal(3)
            };

            const streakData = buildStreakData(stats);
            expect(streakData.currentStreak).toBe(0);
            expect(streakData.longestStreak).toBe(10);
            expect(streakData.isChantedToday).toBe(false);
        });
    });
});
