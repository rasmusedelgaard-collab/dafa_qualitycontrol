import { describe, expect, it } from 'vitest';
import type { NotificationPreference, NotificationType } from '../api/types';
import { channelState, groupPreferences, setChannel } from './notificationPrefs';

const pref = (type: string, inApp = true, email = true) => ({ type: type as NotificationType, inApp, email }) as NotificationPreference;

describe('notification preferences', () => {
  it('puts the types in sections in a fixed order, leaves out empty ones and keeps unknown types under Other', () => {
    const groups = groupPreferences([pref('capaClosed'), pref('ncrReview'), pref('inspectionReturned'), pref('capaAssigned'), pref('somethingNew')]);
    expect(groups.map((g) => g.group)).toEqual(['inspections', 'ncr', 'capa', 'other']);
    expect(groups.find((g) => g.group === 'capa')!.prefs.map((p) => p.type)).toEqual(['capaClosed', 'capaAssigned']);
    expect(groups[0]?.title).toBe('nav.inspections');
  });

  it('tells whether a channel is on for all, none or some types', () => {
    expect(channelState([pref('a'), pref('b')], 'inApp')).toBe('all');
    expect(channelState([pref('a', false), pref('b', false)], 'inApp')).toBe('none');
    expect(channelState([pref('a', true, false), pref('b', true, true)], 'email')).toBe('some');
  });

  it('switches one channel for every type and returns only the changed ones, leaving the other channel as it is', () => {
    const prefs = [pref('a', true, false), pref('b', false, true), pref('c', false, false)];
    expect(setChannel(prefs, 'inApp', true)).toEqual([pref('b', true, true), pref('c', true, false)]);
    expect(setChannel(prefs, 'email', false)).toEqual([pref('b', false, false)]);
    expect(setChannel([pref('a')], 'inApp', true)).toEqual([]);
  });
});
