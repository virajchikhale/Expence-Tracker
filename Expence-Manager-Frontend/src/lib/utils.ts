// The API sends null for an amount stored before amounts were checked
export const money = (amount?: number | null) => `₹${amount != null ? amount.toLocaleString() : '--'}`;
