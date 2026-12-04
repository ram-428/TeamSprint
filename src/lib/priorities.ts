/** Issue priorities, most urgent first. Used by the API, the filters and every picker. */
export const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'] as const;
export const PRIORITY_OPTIONS = PRIORITIES.map((p) => ({ value: p as string, label: p as string }));
