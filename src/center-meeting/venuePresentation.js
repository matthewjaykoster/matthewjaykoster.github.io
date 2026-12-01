export const VENUE_COLORS = ['#d1492e', '#177e89', '#3267a8', '#658b38', '#a34378'];

export function getVenueColor(index) {
    return VENUE_COLORS[index % VENUE_COLORS.length];
}