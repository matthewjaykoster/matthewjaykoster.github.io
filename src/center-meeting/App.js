import { useEffect, useMemo, useRef, useState } from 'react';
import CenterMap from './CenterMap';
import { Location, parseCoordinatePair } from './Location';
import { RemoteRequestError } from './providers/OpenStreetMapProvider';
import { CenterMeetingService } from './services/CenterMeetingService';
import { getVenueColor } from './venuePresentation';

const CATEGORY_META = {
    activity: { label: 'Activity', icon: '🎯' },
    bar: { label: 'Bar', icon: '🍻' },
    coffee: { label: 'Coffee', icon: '☕' },
    other: { label: 'Other', icon: '📍' },
    park: { label: 'Park', icon: '🌳' },
    restaurant: { label: 'Restaurant', icon: '🍽️' },
};

const CATEGORY_ORDER = ['coffee', 'activity', 'bar', 'park', 'restaurant', 'other'];
const centerMeetingService = new CenterMeetingService();
const VALIDATION_DELAY_MS = 500;
const COMPUTE_REQUEST_DELAY_MS = 1000;

function createLocation(name, address, type, latitude, longitude) {
    const nextLocation = new Location();
    nextLocation.name = name;
    nextLocation.address = address;
    nextLocation.type = type;
    nextLocation.latitude = latitude ?? null;
    nextLocation.longitude = longitude ?? null;
    nextLocation.coordinateInput = Number.isFinite(latitude) && Number.isFinite(longitude)
        ? `${latitude}, ${longitude}`
        : '';
    nextLocation.coordinatesVisible = false;
    return nextLocation;
}

function buildSampleLocations() {
    const baseLocations = [
        createLocation('Home', '', 'coffee', null, null),
        createLocation('Work', '', 'restaurant', null, null),
    ];

    return baseLocations;
}

function getTypeLabel(type) {
    return CATEGORY_META[type]?.label ?? 'Location';
}

function getTypeIcon(type) {
    return CATEGORY_META[type]?.icon ?? '📍';
}

function getWebsiteHref(website) {
    if (!website) {
        return null;
    }

    return /^https?:\/\//i.test(website) ? website : `https://${website}`;
}

function isLocationAddressValid(location) {
    return Boolean(location.address && location.address.trim().length > 0 && location.address.trim() !== 'Add a home address');
}

function getLocationError(location, resultGeocodeErrors = {}) {
    if (resultGeocodeErrors[location.id]) {
        return resultGeocodeErrors[location.id];
    }

    if (!location.address || !location.address.trim()) {
        return 'Please add a street address.';
    }

    if (location.address.trim() === 'Add a home address') {
        return 'Please enter a real address.';
    }

    return null;
}

function LocationEditor({ location, onDelete, onChange, hasError, isPendingValidation, errorMessage }) {
    return (
        <div className={`location-card ${hasError ? 'location-card-invalid' : ''}`}>
            <div className="location-card-header">
                <span className="type-badge" title={hasError ? 'Address needs attention' : 'Valid address'}>{hasError ? '⚠️' : '📍'}</span>
                <button type="button" className="delete-button" onClick={() => onDelete(location.id)} aria-label="Delete location">
                    Remove
                </button>
            </div>

            <label className="field-group">
                <span>Name</span>
                <input
                    type="text"
                    value={location.name || ''}
                    placeholder="Home, Work, Parents..."
                    onChange={(event) => onChange(location.id, 'name', event.target.value)}
                />
            </label>

            <label className="field-group">
                <span>Address</span>
                <input
                    className={hasError ? 'input-invalid' : ''}
                    type="text"
                    value={location.address || ''}
                    placeholder="123 Main St, City, State"
                    onChange={(event) => onChange(location.id, 'address', event.target.value)}
                />
                {isPendingValidation && !hasError && <small className="field-pending">Checking address…</small>}
                {hasError && <small className="field-error">{errorMessage || 'Please enter a valid address.'}</small>}
            </label>

            {location.coordinatesVisible && (
                <div className="coordinate-field">
                    <label className="field-group">
                        <span>Latitude, Longitude</span>
                        <input
                            type="text"
                            value={location.coordinateInput || ''}
                            placeholder="44.809, -85.183"
                            aria-label={`Latitude and longitude for ${location.name || 'address'}`}
                            onChange={(event) => onChange(location.id, 'coordinateInput', event.target.value)}
                        />
                    </label>
                    {hasError && (
                        <a
                            className="coordinate-help"
                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location.address)}`}
                            target="_blank"
                            rel="noreferrer"
                            title="In Maps, right-click or long-press the location, then copy and paste its coordinates here."
                        >
                            Open address in Google Maps
                        </a>
                    )}
                </div>
            )}
        </div>
    );
}

function getUserFriendlyRemoteError(error) {
    if (error instanceof RemoteRequestError) {
        if (error.status === 429) {
            return {
                title: 'Too many requests',
                message: 'The location service is temporarily busy. Please wait a moment and try again.',
            };
        }

        if (error.status === 502) {
            return {
                title: 'Nearby places service is overloaded',
                message: 'Your addresses were found and the midpoint is shown on the map, but the public OpenStreetMap service is at capacity and could not return nearby places. Explore the map or wait a minute and retry.',
            };
        }

        if (error.status >= 500) {
            return {
                title: 'Service temporarily unavailable',
                message: 'We could not reach the location service right now. Please try again in a moment.',
            };
        }

        if (error.status === 403 || error.status === 401) {
            return {
                title: 'Location access is blocked',
                message: 'The location service is not allowing requests right now. Please try again later.',
            };
        }

        return {
            title: 'We could not refresh the map data',
            message: 'Please try again in a moment.',
        };
    }

    if (!navigator.onLine) {
        return {
            title: 'You are offline',
            message: 'Please reconnect to the internet and try again.',
        };
    }

    return {
        title: 'Something went wrong',
        message: 'We could not refresh the meetup suggestions. Please try again in a moment.',
    };
}

function getGoogleMapsUrl(center) {
    if (!Number.isFinite(center?.latitude) || !Number.isFinite(center?.longitude)) {
        return null;
    }

    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${center.latitude},${center.longitude}`)}`;
}

export default function CenterMeetingApp() {
    const [locations, setLocations] = useState(() => buildSampleLocations());
    const [preferredType, setPreferredType] = useState('coffee');
    const [radius, setRadius] = useState(3);
    const [suggestion, setSuggestion] = useState({
        name: 'Calculating midpoint…',
        detail: 'Finding the best meetup nearby.',
        type: preferredType,
        distance: '—',
        center: null,
    });
    const [nearbyVenues, setNearbyVenues] = useState([]);
    const [remoteError, setRemoteError] = useState(null);
    const [retryCountdown, setRetryCountdown] = useState(null);
    const [retryRequestKey, setRetryRequestKey] = useState(0);
    const [isLoading, setIsLoading] = useState(false);
    const [pendingAddressIds, setPendingAddressIds] = useState([]);
    const [resultGeocodeErrors, setResultGeocodeErrors] = useState({});
    const latestRequestIdRef = useRef(0);
    const abortControllerRef = useRef(null);
    const retryImmediatelyRef = useRef(false);
    const retryCooldownUntilRef = useRef(0);
    const skipNextComputeRef = useRef(false);
    const validationTimersRef = useRef({});
    const validLocations = useMemo(
        () => locations.filter((location) => isLocationAddressValid(location)),
        [locations]
    );
    const hasNonEmptyInvalidLocations = useMemo(
        () => locations.some((location) => Boolean(location.address && location.address.trim()) && !isLocationAddressValid(location)),
        [locations]
    );
    const readyToCompute = useMemo(
        () => validLocations.length >= 2 && !hasNonEmptyInvalidLocations,
        [validLocations, hasNonEmptyInvalidLocations]
    );
    const hasInvalidLocations = useMemo(
        () => locations.some((location) => !isLocationAddressValid(location)),
        [locations]
    );

    function persistResolvedLocations(resolvedLocations) {
        const shouldPersistCoordinates = resolvedLocations.some((resolved) => {
            const current = validLocations.find((location) => location.id === resolved.id);
            const coordinateInput = Number.isFinite(resolved.latitude) && Number.isFinite(resolved.longitude)
                ? `${resolved.latitude}, ${resolved.longitude}`
                : current?.coordinateInput || '';
            return current && (
                !current.coordinatesVisible ||
                current.latitude !== (resolved.latitude ?? null) ||
                current.longitude !== (resolved.longitude ?? null) ||
                current.coordinateInput !== coordinateInput
            );
        });

        if (!shouldPersistCoordinates) {
            return;
        }

        skipNextComputeRef.current = true;
        setLocations((current) => current.map((location) => {
            const resolved = resolvedLocations.find((entry) => entry.id === location.id);
            if (!resolved) {
                return location;
            }

            const coordinateInput = Number.isFinite(resolved.latitude) && Number.isFinite(resolved.longitude)
                ? `${resolved.latitude}, ${resolved.longitude}`
                : location.coordinateInput || '';

            return {
                ...location,
                coordinatesVisible: true,
                coordinateInput,
                latitude: resolved.latitude ?? null,
                longitude: resolved.longitude ?? null,
            };
        }));
    }

    useEffect(() => {
        if (!remoteError || retryCountdown === null || retryCountdown <= 0) {
            return undefined;
        }

        const timerId = setTimeout(() => {
            setRetryCountdown((current) => current === null ? null : Math.max(0, current - 1));
        }, 1000);

        return () => clearTimeout(timerId);
    }, [remoteError, retryCountdown]);

    useEffect(() => {
        Object.keys(validationTimersRef.current).forEach((locationId) => {
            const location = locations.find((entry) => entry.id.toString() === locationId);
            if (!location || isLocationAddressValid(location)) {
                clearTimeout(validationTimersRef.current[locationId]);
                delete validationTimersRef.current[locationId];
            }
        });

        locations.forEach((location) => {
            if (!location.address || location.address.trim() === '' || location.address.trim() === 'Add a home address') {
                if (!validationTimersRef.current[location.id]) {
                    validationTimersRef.current[location.id] = setTimeout(() => {
                        setPendingAddressIds((current) => current.filter((id) => id !== location.id));
                    }, VALIDATION_DELAY_MS);
                    setPendingAddressIds((current) => [...new Set([...current, location.id])]);
                }
                return;
            }

            if (validationTimersRef.current[location.id]) {
                clearTimeout(validationTimersRef.current[location.id]);
                delete validationTimersRef.current[location.id];
            }
            setPendingAddressIds((current) => current.filter((id) => id !== location.id));
        });

        return () => {
            Object.values(validationTimersRef.current).forEach((timer) => clearTimeout(timer));
            validationTimersRef.current = {};
        };
    }, [locations]);

    useEffect(() => {
        if (skipNextComputeRef.current) {
            skipNextComputeRef.current = false;
            return undefined;
        }

        if (Date.now() < retryCooldownUntilRef.current) {
            return undefined;
        }

        if (!readyToCompute) {
            if (validLocations.length < 2) {
                abortControllerRef.current?.abort();
                setNearbyVenues([]);
                setIsLoading(false);
                setRemoteError(null);
                setRetryCountdown(null);
                setSuggestion({
                    name: 'Need 2 valid addresses',
                    detail: 'Add at least two complete addresses before calculating the meetup midpoint.',
                    type: preferredType,
                    distance: '—',
                    center: null,
                });
                return undefined;
            }

            if (hasNonEmptyInvalidLocations) {
                abortControllerRef.current?.abort();
                setNearbyVenues([]);
                setIsLoading(false);
                setRemoteError(null);
                setRetryCountdown(null);
                setSuggestion({
                    name: 'Fix the highlighted address',
                    detail: 'The location service could not use one of the entered addresses yet. Please review the highlighted entry before calculating the meetup midpoint.',
                    type: preferredType,
                    distance: '—',
                    center: null,
                });
                return undefined;
            }
        }

        const requestId = ++latestRequestIdRef.current;
        const requestDelay = retryImmediatelyRef.current ? 0 : COMPUTE_REQUEST_DELAY_MS;
        retryImmediatelyRef.current = false;
        const timeoutId = setTimeout(async () => {
            const controller = new AbortController();
            abortControllerRef.current?.abort();
            abortControllerRef.current = controller;
            setIsLoading(true);
            setNearbyVenues([]);
            setRemoteError(null);
            setRetryCountdown(null);

            console.log('Center Meeting compute request triggered', {
                validLocationsCount: validLocations.length,
                readyToCompute,
                addresses: validLocations.map((location) => ({
                    name: location.name,
                    address: location.address,
                })),
            });

            try {
                const result = await centerMeetingService.getSuggestedMeetup(validLocations, preferredType, radius, controller.signal);

                if (requestId !== latestRequestIdRef.current) {
                    return;
                }

                const center = result?.center || null;
                setResultGeocodeErrors(result?.geocodeErrors || {});

                persistResolvedLocations(result?.resolvedLocations || []);

                if (result?.geocodeErrors && Object.keys(result.geocodeErrors).length > 0) {
                    setSuggestion({
                        name: 'Address needs attention',
                        detail: 'One or more addresses could not be confirmed. Please review the highlighted entries and try again.',
                        type: preferredType,
                        distance: '—',
                        center,
                    });
                    setNearbyVenues([]);
                    return;
                }

                setSuggestion({
                    name: result.suggestion.name,
                    detail: `${getTypeLabel(result.suggestion.type)} meetup near the midpoint of the group, with room to gather and talk.`,
                    type: result.suggestion.type,
                    distance: result.suggestion.distance,
                    center,
                });
                setNearbyVenues(result.venues || []);
            } catch (error) {
                if (error?.name === 'AbortError' || requestId !== latestRequestIdRef.current) {
                    return;
                }

                const friendlyError = getUserFriendlyRemoteError(error);
                console.error('Center Meeting remote request failed:', {
                    message: error?.message,
                    status: error?.status,
                    name: error?.name,
                    preferredType,
                    radius,
                    validLocationsCount: validLocations.length,
                    locations: validLocations.map((location) => ({
                        name: location.name,
                        address: location.address,
                    })),
                    error,
                });
                setRemoteError(friendlyError);
                retryCooldownUntilRef.current = Date.now() + 30000;
                setRetryCountdown(30);
                persistResolvedLocations(error?.resolvedLocations || []);
                const center = error?.center || centerMeetingService.computeCenter(validLocations);
                setSuggestion({
                    name: 'Nearby suggestions unavailable',
                    detail: friendlyError.message,
                    type: preferredType,
                    distance: '—',
                    center: center || null,
                });
                setNearbyVenues([]);
            } finally {
                if (requestId === latestRequestIdRef.current) {
                    setIsLoading(false);
                }
            }
        }, requestDelay);

        return () => {
            latestRequestIdRef.current += 1;
            clearTimeout(timeoutId);
            abortControllerRef.current?.abort();
        };
    }, [readyToCompute, validLocations, hasNonEmptyInvalidLocations, preferredType, radius, retryRequestKey]);

    const venueList = useMemo(() => nearbyVenues.slice(0, 5), [nearbyVenues]);
    const hasResolvedMapCenter = validLocations.length >= 2 && validLocations.every(
        (location) => Number.isFinite(location.latitude) && Number.isFinite(location.longitude)
    );
    const mapCenter = hasResolvedMapCenter ? centerMeetingService.computeCenter(validLocations) : null;
    const googleMapsUrl = getGoogleMapsUrl(mapCenter);

    function handleRetryRequest() {
        if (retryCountdown !== 0 || isLoading) {
            return;
        }

        retryImmediatelyRef.current = true;
        retryCooldownUntilRef.current = 0;
        setRetryCountdown(null);
        setRemoteError(null);
        setRetryRequestKey((current) => current + 1);
    }

    function handleAddLocation() {
        const nextLocation = createLocation('New address', '', preferredType, null, null);
        setLocations((current) => [...current, nextLocation]);
    }

    function handleDeleteLocation(id) {
        setLocations((current) => current.filter((location) => location.id !== id));
    }

    function handleLocationChange(id, field, value) {
        setLocations((current) => current.map((location) => {
            if (location.id !== id) {
                return location;
            }
            const nextLocation = {
                ...location,
                [field]: value,
            };

            if (field === 'address') {
                nextLocation.latitude = null;
                nextLocation.longitude = null;
                nextLocation.coordinateInput = '';
                nextLocation.coordinatesVisible = false;
                setResultGeocodeErrors((currentErrors) => {
                    const updatedErrors = { ...currentErrors };
                    delete updatedErrors[id];
                    return updatedErrors;
                });
            } else if (field === 'coordinateInput') {
                const coordinates = parseCoordinatePair(value);
                nextLocation.latitude = coordinates?.latitude ?? null;
                nextLocation.longitude = coordinates?.longitude ?? null;
                setResultGeocodeErrors((currentErrors) => {
                    const updatedErrors = { ...currentErrors };
                    delete updatedErrors[id];
                    return updatedErrors;
                });
            }

            return nextLocation;
        }));
    }

    const geocodeErrorsByLocation = resultGeocodeErrors;

    return (
        <div className="center-meeting-layout">
            <aside className="locations-panel">
                <div className="sidebar-header">
                    <div>
                        <p className="eyebrow">Group meetup</p>
                        <h2>Addresses</h2>
                    </div>
                    <button type="button" className="primary-button" onClick={handleAddLocation}>Add</button>
                </div>

                <div className="locations-list">
                    {locations.length === 0 ? (
                        <div className="empty-state">
                            Add a few addresses to start calculating a shared meetup spot.
                        </div>
                    ) : (
                        locations.map((location) => (
                            <LocationEditor
                                key={location.id}
                                location={location}
                                onChange={handleLocationChange}
                                onDelete={handleDeleteLocation}
                                hasError={!isLocationAddressValid(location) || Boolean(geocodeErrorsByLocation[location.id])}
                                isPendingValidation={pendingAddressIds.includes(location.id)}
                                errorMessage={getLocationError(location, geocodeErrorsByLocation)}
                            />
                        ))
                    )}
                </div>
            </aside>

            <main className="suggestion-panel">
                <header className="meeting-header">
                    <div>
                        <p className="eyebrow">Smart meetup planning</p>
                        <h1>Center Meeting</h1>
                    </div>
                    <div className="header-badge">{locations.length} addresses</div>
                </header>

                {remoteError && (
                    <div className="remote-error-banner" role="alert">
                        <span className="remote-error-icon" aria-hidden="true">⚠️</span>
                        <div>
                            <strong>{remoteError.title}</strong>
                            <p>{remoteError.message}</p>
                            <button
                                type="button"
                                className="retry-button"
                                disabled={retryCountdown !== 0 || isLoading}
                                aria-live="off"
                                onClick={handleRetryRequest}
                            >
                                {retryCountdown === 0 ? 'Retry Request' : `Retry in ${retryCountdown ?? 30}s`}
                            </button>
                        </div>
                    </div>
                )}

                <section className="controls-card">
                    <div className="field-group compact">
                        <span>Preferred venue</span>
                        <select value={preferredType} onChange={(event) => setPreferredType(event.target.value)}>
                            {CATEGORY_ORDER.map((value) => (
                                <option key={value} value={value}>{getTypeLabel(value)}</option>
                            ))}
                        </select>
                    </div>

                    <div className="field-group compact">
                        <span>Search radius</span>
                        <input
                            type="range"
                            min="0.5"
                            max="25"
                            step="0.5"
                            value={radius}
                            onChange={(event) => setRadius(Number(event.target.value))}
                        />
                        <strong>{radius} mi</strong>
                    </div>
                </section>

                <section className="result-card">
                    <div className="map-preview">
                        {hasResolvedMapCenter ? (
                            <>
                                <CenterMap center={mapCenter} radiusMiles={radius} venues={venueList} />
                                <a className="map-open-link" href={googleMapsUrl} target="_blank" rel="noreferrer">
                                    Explore this area in Google Maps
                                </a>
                            </>
                        ) : (
                            <p className="map-placeholder">
                                {readyToCompute ? 'Locating addresses and preparing your map…' : 'Add at least two valid addresses to preview the map.'}
                            </p>
                        )}
                    </div>

                    <div className="result-copy">
                        <div className="result-kicker">
                            <span className="result-icon">{getTypeIcon(suggestion.type)}</span>
                            {isLoading ? (
                                <span className="searching-status" role="status">
                                    <span className="searching-spinner" aria-hidden="true" />
                                    Searching…
                                </span>
                            ) : (
                                <span>Suggested meetup</span>
                            )}
                        </div>

                        <h3>{suggestion.name}</h3>
                        <p>{suggestion.detail}</p>

                        <div className="stats-grid">
                            <div>
                                <label>Center</label>
                                <strong>{mapCenter ? `${mapCenter.latitude.toFixed(3)}, ${mapCenter.longitude.toFixed(3)}` : '—'}</strong>
                            </div>
                            <div>
                                <label>Search Radius</label>
                                <strong>{radius} mi</strong>
                            </div>
                            <div>
                                <label>Venue type</label>
                                <strong>{getTypeLabel(suggestion.type)}</strong>
                            </div>
                            <div>
                                <label>Nearby</label>
                                <strong>{venueList.length} options</strong>
                            </div>
                        </div>
                    </div>
                </section>

                {venueList.length > 0 ? (
                    <section className="venue-results" aria-labelledby="venue-results-title">
                        <div className="venue-results-header">
                            <h2 id="venue-results-title">Nearby suggestions</h2>
                            <span>{venueList.length} places</span>
                        </div>
                        <div className="venue-card-list">
                            {venueList.map((venue, index) => {
                                const websiteHref = getWebsiteHref(venue.website);
                                const phoneHref = venue.phone ? `tel:${venue.phone.replace(/[^\d+]/g, '')}` : null;
                                const venueSearchQuery = [venue.name, venue.address].filter(Boolean).join(', ')
                                    || `${venue.latitude},${venue.longitude}`;
                                const googleMapsHref = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venueSearchQuery)}`;

                                return (
                                    <article className="venue-card" key={venue.id}>
                                        <header className="venue-card-header">
                                            <span className="venue-card-number" style={{ backgroundColor: getVenueColor(index) }}>{index + 1}</span>
                                            <div className="venue-card-title">
                                                <h3>{venue.name}</h3>
                                                <span className="venue-card-type">
                                                    <span aria-hidden="true">{getTypeIcon(venue.type)}</span>
                                                    {getTypeLabel(venue.type)}
                                                </span>
                                            </div>
                                        </header>

                                        {venue.address && <p className="venue-card-address">{venue.address}</p>}

                                        <dl className="venue-card-facts">
                                            <div>
                                                <dt>Hours</dt>
                                                <dd>{venue.openingHours || 'Not listed by OpenStreetMap'}</dd>
                                            </div>
                                            <div>
                                                <dt>Phone</dt>
                                                <dd>{phoneHref ? <a href={phoneHref}>{venue.phone}</a> : 'Not listed by OpenStreetMap'}</dd>
                                            </div>
                                            <div>
                                                <dt>Website</dt>
                                                <dd>{websiteHref ? <a href={websiteHref} target="_blank" rel="noreferrer">Visit website</a> : 'Not listed by OpenStreetMap'}</dd>
                                            </div>
                                            <div>
                                                <dt>From midpoint</dt>
                                                <dd>About {venue.distanceMiles.toFixed(1)} mi</dd>
                                            </div>
                                        </dl>

                                        {venue.details?.length > 0 && (
                                            <ul className="venue-card-details">
                                                {venue.details.map((detail) => <li key={detail}>{detail}</li>)}
                                            </ul>
                                        )}

                                        <a className="venue-source-link" href={googleMapsHref} target="_blank" rel="noreferrer">View in Google Maps</a>
                                    </article>
                                );
                            })}
                        </div>
                    </section>
                ) : (
                    !isLoading && hasResolvedMapCenter && !remoteError && (
                        <p className="venue-results-empty">No nearby places were found in this search radius.</p>
                    )
                )}
            </main>
        </div>
    );
}
