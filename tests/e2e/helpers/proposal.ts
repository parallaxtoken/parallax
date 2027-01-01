import { readFileSync } from 'node:fs';

/** Reads the budget table in PROPOSAL.md: [milestone 1, milestone 2, milestone 3, total] for each row. */
export function readProposalBudget(): { areas: number[][]; total: number[] } {
  const rows = readFileSync('PROPOSAL.md', 'utf8')
    .split(/\r?\n/)
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .filter((cells) => cells.length === 5 && cells.slice(1).every((c) => /^\**\\\$[\d,]+\**$/.test(c)))
    .map((cells) => ({ name: cells[0]!.replace(/\*/g, ''), amounts: cells.slice(1).map((c) => Number(c.replace(/[^\d]/g, ''))) }));
  return {
    areas: rows.filter((r) => r.name !== 'Total').map((r) => r.amounts),
    total: rows.find((r) => r.name === 'Total')?.amounts ?? [],
  };
}
