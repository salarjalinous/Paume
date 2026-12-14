# Busyness (next, proposed)

Status: proposed 2026-12-14. Owner: backend-engineer. First cut if the schedule slips.

## Goal

Know before you go: "Usually busy Saturday mornings" and, when fresh, "3 of 6 courts free, reported 12 minutes ago."

## Signals

1. Typical: verified check-ins by court, weekday, and hour over the last 8 weeks, shown only with enough volume (k at least 5 per cell) so no individual can be inferred.
2. Live: a "How many courts are free?" tap (0 to court_count) from a player within the geofence with a fresh session; expires after 45 minutes; at most one per player per court per hour.
3. Wait meter from ratings.

## Privacy

Live reports never show who reported. Typical busyness is aggregated and thresholded; never per player.
