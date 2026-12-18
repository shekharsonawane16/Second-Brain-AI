
// Stores all weekday names in JavaScript Date order (Sunday = 0).
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// Stores short month names in JavaScript Date order (January = 0).
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// Converts a Date object into YYYY-MM-DD format.
function iso(d: Date): string {
  // Adds leading zeros to month and day when needed.
  return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, "0")}-${`${d.getDate()}`.padStart(2, "0")}`;
}

// Adds or subtracts a given number of days from a YYYY-MM-DD date.
function addDays(base: string, days: number): Date {
  // Splits the date into year, month and day numbers.
  const [y, m, d] = base.split("-").map(Number);

  // Creates a date at noon to reduce timezone and daylight-saving issues.
  const date = new Date(y, m - 1, d, 12);

  // Moves the date forward or backward by the given number of days.
  date.setDate(date.getDate() + days);
  return date;
}

// Creates a date using a day and month, choosing this year or next year.
function fromMonthDay(day: number, month: number, today: string): Date | null {
  // Gets the current year from today's date.
  const [y] = today.split("-").map(Number);

  // Rejects invalid day or month numbers.
  if (day < 1 || day > 31 || month < 0 || month > 11) return null;

  // Creates the requested date using the current year.
  const candidate = new Date(y, month, day, 12);

  // Rejects dates that JavaScript changes into another month.
  if (candidate.getMonth() !== month) return null;

  // If the date has already passed, uses the same date next year.
  if (iso(candidate) < today) candidate.setFullYear(y + 1);

  return candidate;
}

// Defines the information returned after parsing a natural-language date.
export interface ParsedDate {
  title: string; // Task title without the detected date expression.
  date: string | null; // Detected date in YYYY-MM-DD format, or null.
  expression: string; // Original date expression found in the task title.
}

/**
 * Extracts a date expression from the end of a task title.
 * The user must confirm the suggested date before it is applied.
 */
export function parseNaturalDate(title: string, today: string): ParsedDate {
  // Removes unnecessary spaces from the user's task title.
  const original = title.trim();

  // Stores date patterns and the functions used to calculate their dates.
  const patterns: Array<{ re: RegExp; resolve: (m: RegExpMatchArray) => Date | null }> = [
    // Detects today or due today.
    { re: /\s+(?:due\s+)?(today)$/i, resolve: () => addDays(today, 0) },

    // Detects tomorrow or due tomorrow.
    { re: /\s+(?:due\s+)?(tomorrow)$/i, resolve: () => addDays(today, 1) },

    // Detects the day after tomorrow.
    { re: /\s+(?:due\s+)?(day\s+after\s+tomorrow)$/i, resolve: () => addDays(today, 2) },

    // Detects next week and calculates a date seven days from today.
    { re: /\s+(?:due\s+)?(next\s+week)$/i, resolve: () => addDays(today, 7) },

    // Detects expressions such as in 3 days or after 5 days.
    { re: /\s+(?:in|after)\s+(\d{1,3})\s+days?$/i, resolve: (m) => addDays(today, Number(m[1])) },

    // Detects expressions such as in 2 weeks or after 3 weeks.
    { re: /\s+(?:in|after)\s+(\d{1,2})\s+weeks?$/i, resolve: (m) => addDays(today, Number(m[1]) * 7) },

    // Detects weekday expressions such as on monday or next friday.
    {
      re: /\s+(?:by|on|due)?\s*(next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/i,
      resolve: (m) => {
        // Finds the numeric position of the requested weekday.
        const target = DAYS.indexOf(m[2].toLowerCase());

        // Gets today's year, month and day.
        const [y, mo, d] = today.split("-").map(Number);

        // Creates a Date object for today.
        const now = new Date(y, mo - 1, d, 12);

        // Calculates how many days remain until the requested weekday.
        let diff = (target - now.getDay() + 7) % 7;

        // If it is today or the user says next, moves to the following week.
        if (diff === 0 || m[1]) diff += 7;

        return addDays(today, diff);
      }
    },

    // Detects dates such as 15 jan or 20th march.
    {
      re: /\s+(?:by|on|due)?\s*(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*$/i,
      resolve: (m) => fromMonthDay(Number(m[1]), MONTHS.indexOf(m[2].toLowerCase()), today)
    },

    // Detects dates such as jan 15 or march 20th.
    {
      re: /\s+(?:by|on|due)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?$/i,
      resolve: (m) => fromMonthDay(Number(m[2]), MONTHS.indexOf(m[1].toLowerCase()), today)
    },

    // Detects numeric dates such as 15/01, 15-01-2027 or 15/01/27.
    {
      re: /\s+(?:by|on|due)?\s*(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?$/,
      resolve: (m) => {
        // Extracts the day and converts the month into JavaScript's zero-based format.
        const day = Number(m[1]);
        const month = Number(m[2]) - 1;

        // First calculates the date using the current or next year.
        let date = fromMonthDay(day, month, today);
        if (!date) return null;

        // If a year is provided, uses that explicitly provided year.
        if (m[3]) {
          const year = Number(m[3].length === 2 ? `20${m[3]}` : m[3]);
          const explicit = new Date(year, month, day, 12);

          // Accepts the explicit date only if JavaScript keeps the requested month.
          if (explicit.getMonth() === month) date = explicit;
        }

        return date;
      }
    }
  ];

  // Checks each date pattern against the user's task title.
  for (const { re, resolve } of patterns) {
    const match = original.match(re);

    // Skips the pattern if no date expression is found.
    if (!match) continue;

    // Calculates the actual date using the matching pattern.
    const date = resolve(match);

    // Skips the pattern if the date is invalid.
    if (!date) continue;

    // Returns the cleaned task title, detected date and original expression.
    return {
      title: original.slice(0, match.index).trim(),
      date: iso(date),
      expression: match[0].trim()
    };
  }

  // Returns the original title when no supported date expression is found.
  return { title: original, date: null, expression: "" };
}
