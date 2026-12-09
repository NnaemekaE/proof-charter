import { describe, expect, it } from 'vitest';
import { addDays, fiscalCheck, quarterEndsBetween } from '../src/model/fiscal.ts';

describe('fiscal quarter ends', () => {
  it('handles a February fiscal year', () => {
    expect(quarterEndsBetween(2, '2027-01-01', '2027-12-31')).toEqual([
      '2027-01-31',
      '2027-04-30',
      '2027-07-31',
      '2027-10-31',
    ]);
  });
  it('handles a calendar fiscal year, including leap years', () => {
    expect(quarterEndsBetween(1, '2028-01-01', '2028-12-31')).toEqual([
      '2028-03-31',
      '2028-06-30',
      '2028-09-30',
      '2028-12-31',
    ]);
  });
});

describe('fiscal-calendar check', () => {
  it('flags a window that straddles a quarter end and suggests a start that does not', () => {
    const f = fiscalCheck(2, '2027-03-15', 90, 14);
    expect(f.straddles).toBe(true);
    expect(f.quarterEnds).toEqual([{ date: '2027-04-30', day: 47 }]);
    expect(f.suggestedDay0).toBe('2027-05-01');
    const g = fiscalCheck(2, f.suggestedDay0!, 90, 14);
    expect(g.straddles).toBe(false);
    // The suggestion avoids the quarter end but not the pull-forward zone before the next one,
    // and the note says so with the number of days left in the zone.
    expect(f.suggestedPullForwardDays).toBe(g.pullForwardDays);
    expect(g.pullForwardDays).toBeGreaterThan(0);
    expect(f.notes.join(' ')).toContain(
      `${g.pullForwardDays} of 90 window days still sit in the 14-day pull-forward zone`,
    );
  });
  it('counts pull-forward days inside the window', () => {
    const f = fiscalCheck(1, '2027-01-04', 90, 14);
    expect(f.pullForwardDays).toBe(14);
    expect(f.lastDay).toBe(addDays('2027-01-04', 89));
  });
});
