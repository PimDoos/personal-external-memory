import { clearNodeChildren, createButtonNode, createFormDataObject, createNode, createSelectNode, withButtonLoading, wrapCollapsible } from "../dom.js";
import { createPersonAvatar } from "../avatar.js";
import { formatDateTime } from "../ui.js";
import {
    associationDateRangeLabel,
    createAssociationEditForm,
    createAssociationDateFields,
    isAssociationActive,
} from "../associationDates.js";
import {
    addLocationRadiusLayer,
    createLocationMarkerIcon,
    getLocationMarkerRule,
    getMapStyle,
    summarizeLocationAssociations,
} from "../mapUtils.js";

export function createLocationsRenderer({ state, caches, actions, common }) {
    const {
        filtered,
        sortItems,
        createEventCard,
        createListItem,
        createAssociatedPeopleAvatarRow,
        renderSimpleList,
    } = common;
    const miniMapMedia = window.matchMedia("(min-width: 1200px) and (orientation: landscape)");
    const miniMapThemeMedia = window.matchMedia("(prefers-color-scheme: dark)");
    const neighborRadiusMeters = 5000;
    const earthCircumferenceMeters = 40075016.6856;
    let locationMiniMap = null;
    let locationMiniMapTileLayer = null;
    let locationMiniMapTheme = null;
    let locationMiniMapNode = null;
    let locationMiniMapKey = "";

    function disposeLocationMiniMap() {
        if (locationMiniMap) {
            locationMiniMap.remove();
        }
        locationMiniMap = null;
        locationMiniMapTileLayer = null;
        locationMiniMapTheme = null;
        locationMiniMapNode = null;
        locationMiniMapKey = "";
    }

    async function syncLocationMiniMapTheme(map) {
        const isDark = miniMapThemeMedia.matches;
        const nextTheme = isDark ? "dark" : "light";
        if (locationMiniMapTheme === nextTheme && locationMiniMapTileLayer) {
            return;
        }

        const style = await getMapStyle(isDark);
        if (locationMiniMap !== map || miniMapThemeMedia.matches !== isDark || !map.getContainer().isConnected) {
            return;
        }

        const previousTileLayer = locationMiniMapTileLayer;
        locationMiniMapTileLayer = window.L.maplibreGL({ style }).addTo(map);
        locationMiniMapTheme = nextTheme;
        if (previousTileLayer) {
            map.removeLayer(previousTileLayer);
        }
    }

    function getLocationMarkerRuleFor(location) {
        const associations = caches.locationAssociations.get(location.id) || location.associations || [];
        return getLocationMarkerRule(summarizeLocationAssociations(associations));
    }

    function distanceBetweenCoordinates(first, second) {
        const radians = Math.PI / 180;
        const latitudeDelta = (second.lat - first.lat) * radians;
        const longitudeDelta = (second.lon - first.lon) * radians;
        const latitudeOne = first.lat * radians;
        const latitudeTwo = second.lat * radians;
        const haversine = Math.sin(latitudeDelta / 2) ** 2
            + Math.cos(latitudeOne) * Math.cos(latitudeTwo) * Math.sin(longitudeDelta / 2) ** 2;
        return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
    }

    function getNearbyLocations(location, coords) {
        return (state.data.locations || [])
            .filter((otherLocation) => Number(otherLocation.id) !== Number(location.id))
            .map((otherLocation) => ({
                location: otherLocation,
                coords: inferLocationCoordinates(otherLocation),
            }))
            .filter((entry) => entry.coords
                && distanceBetweenCoordinates(coords, entry.coords) <= neighborRadiusMeters)
            .sort((left, right) => {
                return distanceBetweenCoordinates(coords, left.coords) - distanceBetweenCoordinates(coords, right.coords);
            });
    }

    function getMiniMapZoom(map, latitude, radius) {
        const desiredWidthMeters = Math.max(1, radius * 4);
        const latitudeScale = Math.max(0.000001, Math.cos(latitude * Math.PI / 180));
        const zoom = Math.log2(
            (earthCircumferenceMeters * latitudeScale * map.getSize().x)
            / (256 * desiredWidthMeters)
        );
        return Math.max(2, zoom);
    }

    function buildLocationMiniMap(location, coords) {
        if (!coords) {
            disposeLocationMiniMap();
            return null;
        }

        const markerLocations = [
            { location, coords, isCurrent: true },
            ...getNearbyLocations(location, coords).map((neighbor) => ({ ...neighbor, isCurrent: false })),
        ];
        const mapKey = markerLocations
            .map(({ location: markerLocation, coords: markerCoords, isCurrent }) => {
                return `${markerLocation.id}:${markerCoords.lat}:${markerCoords.lon}:${Number(markerLocation.radius) || 50}:${getLocationMarkerRuleFor(markerLocation)}:${isCurrent}`;
            })
            .join("|");
        if (locationMiniMapKey !== mapKey || !locationMiniMapNode) {
            disposeLocationMiniMap();
            locationMiniMapNode = createNode("div", {
                className: "location-mini-map",
                attrs: { "aria-label": "Map preview of this location" },
            });
            locationMiniMapKey = mapKey;
        }
        const mapNode = locationMiniMapNode;
        if (!miniMapMedia.matches || !window.L || typeof window.L.maplibreGL !== "function") {
            return mapNode;
        }

        window.requestAnimationFrame(() => {
            if (!mapNode.isConnected || !miniMapMedia.matches || locationMiniMapNode !== mapNode) {
                return;
            }

            if (locationMiniMap) {
                locationMiniMap.invalidateSize({ pan: false });
                locationMiniMap.setView(
                    [coords.lat, coords.lon],
                    getMiniMapZoom(locationMiniMap, coords.lat, Number(location.radius) || 50),
                    { animate: false }
                );
                return;
            }

            const radius = Number(location.radius) || 50;
            const map = window.L.map(mapNode, {
                zoomControl: false,
                scrollWheelZoom: false,
                dragging: false,
                doubleClickZoom: false,
                keyboard: false,
                minZoom: 2,
                zoomSnap: 0,
            }).setView([coords.lat, coords.lon], 14);
            locationMiniMap = map;

            markerLocations.forEach(({ location: markerLocation, coords: markerCoords, isCurrent }) => {
                const markerRule = getLocationMarkerRuleFor(markerLocation);
                const markerCenter = [markerCoords.lat, markerCoords.lon];
                addLocationRadiusLayer(window.L, map, markerLocation, markerCoords, markerRule);
                const marker = window.L.marker(markerCenter, {
                    icon: createLocationMarkerIcon(
                        window.L,
                        markerRule,
                        displayLocationLabel(markerLocation),
                        isCurrent
                    ),
                    title: displayLocationLabel(markerLocation),
                    interactive: !isCurrent,
                    keyboard: !isCurrent,
                    zIndexOffset: isCurrent ? 1000 : 0,
                }).addTo(map);
                if (!isCurrent) {
                    marker.on("click", () => {
                        void actions.selectLocation(markerLocation.id);
                    });
                }
            });
            map.setView(
                [coords.lat, coords.lon],
                getMiniMapZoom(map, coords.lat, radius),
                { animate: false }
            );

            void syncLocationMiniMapTheme(map);
        });

        return mapNode;
    }

    miniMapThemeMedia.addEventListener("change", () => {
        if (locationMiniMap) {
            void syncLocationMiniMapTheme(locationMiniMap);
        }
    });

    function hasImmichIntegrationConfigured() {
        const settings = state.data.userSettings || {};
        const apiKey = String(settings.immich_api_key || "").trim();
        const baseUrl = String(settings.immich_base_url || "").trim();
        return Boolean(apiKey && baseUrl);
    }

    function parseCoordinates(rawLocation) {
        const value = String(rawLocation || "").trim();
        if (!value) {
            return null;
        }

        const wktPoint = value.match(/^POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)$/i);
        if (wktPoint) {
            const lon = Number(wktPoint[1]);
            const lat = Number(wktPoint[2]);
            if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
                return { lat, lon };
            }
        }

        const matches = value.match(/-?\d+(?:\.\d+)?/g);
        if (!matches || matches.length < 2) {
            return null;
        }

        const first = Number(matches[0]);
        const second = Number(matches[1]);
        if (!Number.isFinite(first) || !Number.isFinite(second)) {
            return null;
        }

        const firstCanBeLat = Math.abs(first) <= 90;
        const firstCanBeLon = Math.abs(first) <= 180;
        const secondCanBeLat = Math.abs(second) <= 90;
        const secondCanBeLon = Math.abs(second) <= 180;

        if (firstCanBeLat && secondCanBeLon) {
            return { lat: first, lon: second };
        }
        if (firstCanBeLon && secondCanBeLat) {
            return { lat: second, lon: first };
        }

        return null;
    }

    function inferLocationCoordinates(location) {
        const lat = location.latitude === null || location.latitude === undefined || location.latitude === ""
            ? Number.NaN
            : Number(location.latitude);
        const lon = location.longitude === null || location.longitude === undefined || location.longitude === ""
            ? Number.NaN
            : Number(location.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
            return { lat, lon };
        }
        return parseCoordinates(location.location);
    }

    function formatCoordinates(coords) {
        if (!coords) {
            return "unable to resolve coordinates";
        }
        return `${coords.lat.toFixed(6)}, ${coords.lon.toFixed(6)}`;
    }

    function displayLocationLabel(location) {
        return location.label || location.location || "(unnamed location)";
    }

    function getLocationTypeOptions(currentValue = "") {
        const entries = state.data.typeLists.locationTypes || [];
        const options = entries.map((entry) => ({ value: entry.name, label: entry.name }));
        if (currentValue && !options.some((option) => option.value === currentValue)) {
            options.unshift({ value: currentValue, label: currentValue });
        }
        if (!options.length) {
            options.push({ value: "", label: "No location types" });
        }
        return options;
    }

    function bindEntityNavigation(item, section, entityId, onPrimaryOpen) {
        item.addEventListener("click", async (event) => {
            if (event.metaKey || event.ctrlKey) {
                event.preventDefault();
                actions.openViewInNewTab(section, entityId);
                return;
            }
            await onPrimaryOpen();
        });

        item.addEventListener("auxclick", (event) => {
            if (event.button !== 1) {
                return;
            }
            event.preventDefault();
            actions.openViewInNewTab(section, entityId);
        });
    }

    function resolveAssociatedEntity(association) {
        switch (association.entity_type) {
            case "person": {
                const person = state.data.people.find((entry) => entry.id === association.entity_id);
                return person
                    ? {
                        section: "people",
                        person,
                        title: `${person.first_name} ${person.last_name || ""}`.trim(),
                        subtitle: "Person",
                        open: async () => {
                            state.activeSection = "people";
                            await actions.selectPerson(person.id);
                        },
                    }
                    : null;
            }
            case "social_circle": {
                const circle = state.data.circles.find((entry) => entry.id === association.entity_id);
                return circle
                    ? {
                        section: "circles",
                        title: circle.name,
                        subtitle: "Circle",
                        open: async () => {
                            state.activeSection = "circles";
                            await actions.selectCircle(circle.id);
                        },
                    }
                    : null;
            }
            case "brand": {
                const brand = state.data.brands.find((entry) => entry.id === association.entity_id);
                return brand
                    ? {
                        section: "brands",
                        title: brand.name,
                        subtitle: "Brand",
                        open: async () => {
                            state.activeSection = "brands";
                            await actions.selectBrand(brand.id);
                        },
                    }
                    : null;
            }
            case "event": {
                const event = state.data.events.find((entry) => entry.id === association.entity_id);
                return event
                    ? {
                        section: "events",
                        event,
                        title: event.title || `Event #${event.id}`,
                        subtitle: `Event · ${formatDateTime(event.start_time || event.date)}`,
                        eventStartTimestamp: new Date(event.start_time || event.date || 0).getTime(),
                        open: async () => {
                            state.activeSection = "events";
                            await actions.selectEvent(event.id);
                        },
                    }
                    : null;
            }
            default:
                return null;
        }
    }

    function buildLocationAssociationForm(location, entityType, associations) {
        const collections = {
            person: state.data.people || [],
            social_circle: state.data.circles || [],
            event: state.data.events || [],
            brand: state.data.brands || [],
        };
        const pluralLabels = {
            person: "people",
            social_circle: "circles",
            event: "events",
            brand: "brands",
        };
        const associatedIds = new Set(associations
            .filter((association) => association.entity_type === entityType)
            .map((association) => Number(association.entity_id)));
        const availableEntities = (collections[entityType] || [])
            .filter((entity) => !associatedIds.has(Number(entity.id)));
        const options = availableEntities.map((entity) => ({
            value: entity.id,
            label: getAssociationEntityLabel(entityType, entity),
        }));
        const form = createNode("form", { className: "inline-form compact-form" });
        form.appendChild(createSelectNode(
            options.length ? options : [{ value: "", label: `No available ${pluralLabels[entityType]}` }],
            "",
            {
                name: "entity_id",
                required: true,
                disabled: !availableEntities.length,
            }
        ));
        form.appendChild(createAssociationDateFields());
        form.appendChild(createButtonNode("Assign", "primary-button", null, {
            type: "submit",
            disabled: !availableEntities.length,
        }));
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const values = createFormDataObject(form);
            const entityId = Number(values.entity_id);
            if (!Number.isInteger(entityId) || entityId <= 0) {
                return;
            }
            const dateRange = {
                start_date: values.start_date || null,
                end_date: values.end_date || null,
            };
            switch (entityType) {
                case "person":
                    await actions.associateLocationToPerson(location.id, entityId, dateRange);
                    break;
                case "social_circle":
                    await actions.associateLocationToCircle(location.id, entityId, dateRange);
                    break;
                case "event":
                    await actions.associateLocationToEvent(location.id, entityId, dateRange);
                    break;
                case "brand":
                    await actions.associateLocationToBrand(location.id, entityId, dateRange);
                    break;
                default:
                    throw new Error(`Unsupported location association type: ${entityType}`);
            }
        });
        return form;
    }

    function getAssociationEntityLabel(entityType, entity) {
        switch (entityType) {
            case "person":
                return `${entity.first_name || ""} ${entity.last_name || ""}`.trim();
            case "event":
                return entity.title || `Event #${entity.id}`;
            case "social_circle":
                return entity.name;
            case "brand":
                return entity.name;
            default:
                return "";
        }
    }

    function removeLocationAssociation(locationId, association) {
        const entityId = Number(association.entity_id);
        switch (association.entity_type) {
            case "person":
                return actions.removeLocationFromPerson(locationId, entityId);
            case "social_circle":
                return actions.removeLocationFromCircle(locationId, entityId);
            case "event":
                return actions.removeLocationFromEvent(locationId, entityId);
            case "brand":
                return actions.removeLocationFromBrand(locationId, entityId);
            default:
                throw new Error(`Unsupported location association type: ${association.entity_type}`);
        }
    }

    function buildLocationEditForm(location) {
        const form = createNode("form", {
            className: "form-grid compact-form",
            attrs: { id: `location-edit-${location.id}` },
        });
        const inferredCoordinates = inferLocationCoordinates(location);

        const labelInput = createNode("input", {
            value: location.label || "",
            attrs: { name: "label", placeholder: "Optional label" },
        });

        const locationInput = createNode("input", {
            value: location.location || "",
            attrs: { name: "location", required: true, placeholder: "Address or coordinates" },
        });

        const typeInput = createSelectNode(
            getLocationTypeOptions(location.location_type || ""),
            location.location_type || getLocationTypeOptions()[0]?.value || "",
            { name: "location_type", required: true, disabled: !((state.data.typeLists.locationTypes || []).length && getLocationTypeOptions(location.location_type || "").length) }
        );
        const radiusInput = createNode("input", {
            value: location.radius ?? 50,
            attrs: { name: "radius", type: "number", min: "0.01", step: "any", required: true },
        });

        form.appendChild(createNode("label", {
            children: [
                createNode("span", { text: "Address or Coordinates" }),
                locationInput,
            ],
        }));

        const mapButton = createNode("button", {
            className: "secondary-button",
            text: "Show on map",
            attrs: { type: "button" },
        });
        mapButton.disabled = !inferredCoordinates;
        mapButton.addEventListener("click", async () => {
            if (!inferredCoordinates) {
                return;
            }
            await actions.openMapAtCoordinates({
                lat: inferredCoordinates.lat,
                lon: inferredCoordinates.lon,
                zoom: 16,
            });
        });

        form.appendChild(createNode("div", {
            className: "location-coordinates-row",
            children: [
                createNode("p", {
                    className: "muted",
                    text: `Inferred coordinates: ${formatCoordinates(inferredCoordinates)}`,
                }),
                mapButton,
            ],
        }));

        form.appendChild(createNode("label", {
            children: [
                createNode("span", { text: "Type" }),
                typeInput,
            ],
        }));

        form.appendChild(createNode("label", {
            children: [
                createNode("span", { text: "Optional label" }),
                labelInput,
            ],
        }));
        form.appendChild(createNode("label", {
            children: [
                createNode("span", { text: "Radius (m)" }),
                radiusInput,
            ],
        }));

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            await withButtonLoading(event.submitter, async () => {
                const payload = createFormDataObject(form);
                if (payload.label === "") {
                    payload.label = null;
                }
                if (payload.location_type === "") {
                    payload.location_type = null;
                }
                await actions.updateLocation(location.id, payload);
            });
        });

        return form;
    }

    function buildImmichGallerySection(items, onRefresh, locationRadius, isLoading) {
        const section = createNode("section", { className: "subpanel" });
        section.appendChild(createNode("div", {
            className: "panel-heading",
            children: [
                createNode("h3", { text: "Photos" }),
                createButtonNode("Refresh", "secondary-button", async () => {
                    await onRefresh();
                }),
            ],
        }));

        const grid = createNode("div", { className: "immich-gallery" });
        grid.setAttribute("aria-busy", String(isLoading));
        if (isLoading) {
            const loadingGrid = createNode("div", {
                className: "immich-gallery__loading",
                attrs: { role: "status", "aria-label": "Loading photos" },
            });
            for (let index = 0; index < 6; index += 1) {
                loadingGrid.appendChild(createNode("span", { className: "immich-gallery__loading-tile" }));
            }
            grid.appendChild(loadingGrid);
        } else if (!items.length) {
            grid.appendChild(createNode("p", {
                className: "muted immich-gallery__empty",
                text: `No photos found within ${locationRadius} meters of this location.`,
            }));
        } else {
            items.forEach((item) => {
                const imageUrl = item.preview_url || item.thumbnail_url || "";
                const title = item.created_at
                    ? `Taken ${formatDateTime(item.created_at)}`
                    : (item.type || "Immich asset");
                const card = createNode("a", {
                    className: "immich-gallery__item",
                    attrs: {
                        href: item.immich_url || "#",
                        target: "_blank",
                        rel: "noopener noreferrer",
                        title,
                    },
                });

                if (imageUrl) {
                    const imageNode = createNode("img", {
                        className: "immich-gallery__image",
                        attrs: {
                            src: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
                            alt: title,
                            loading: "lazy",
                        },
                    });
                    card.appendChild(imageNode);
                    actions.resolveImmichImageUrl(item).then((resolvedUrl) => {
                        if (resolvedUrl) {
                            imageNode.src = resolvedUrl;
                        } else {
                            imageNode.remove();
                            card.appendChild(createNode("span", {
                                className: "immich-gallery__fallback",
                                text: "Open in Immich",
                            }));
                        }
                    }).catch(() => {
                        imageNode.remove();
                        card.appendChild(createNode("span", {
                            className: "immich-gallery__fallback",
                            text: "Open in Immich",
                        }));
                    });
                } else {
                    card.appendChild(createNode("span", {
                        className: "immich-gallery__fallback",
                        text: "Open in Immich",
                    }));
                }

                grid.appendChild(card);
            });
        }
        section.appendChild(grid);
        return section;
    }

    function renderLocationDetail() {
        const panel = document.getElementById("location-detail-panel");
        const form = document.getElementById("location-form");
        const container = document.getElementById("location-detail");
        const mode = state.sidebar.locations;

        if (mode === "hidden") {
            disposeLocationMiniMap();
            panel.classList.add("hidden");
            form.classList.add("hidden");
            container.classList.add("hidden");
            return;
        }

        panel.classList.remove("hidden");
        if (mode === "create") {
            disposeLocationMiniMap();
            form.classList.remove("hidden");
            container.classList.add("hidden");
            return;
        }

        form.classList.add("hidden");
        container.classList.remove("hidden");

        const location = state.data.locations.find((entry) => entry.id === state.selected.locationId);
        if (!location) {
            disposeLocationMiniMap();
            panel.classList.add("hidden");
            return;
        }

        const associations = caches.locationAssociations.get(location.id) || [];
        const immichGalleryItems = caches.immichLocationGallery.get(location.id) || [];
        const isImmichGalleryLoading = caches.immichLocationGalleryLoading.has(location.id);
        const immichConfigured = hasImmichIntegrationConfigured();
        const locationRadius = location.radius ?? 50;
        const associationsWithIndex = associations.map((association, index) => ({ association, index }));
        associationsWithIndex.sort((left, right) => {
            const activityDelta = Number(isAssociationActive(right.association))
                - Number(isAssociationActive(left.association));
            if (activityDelta !== 0) {
                return activityDelta;
            }
            const leftEntity = resolveAssociatedEntity(left.association);
            const rightEntity = resolveAssociatedEntity(right.association);
            const leftIsEvent = left.association.entity_type === "event";
            const rightIsEvent = right.association.entity_type === "event";

            if (leftIsEvent && rightIsEvent) {
                const leftTime = leftEntity?.eventStartTimestamp || Number.POSITIVE_INFINITY;
                const rightTime = rightEntity?.eventStartTimestamp || Number.POSITIVE_INFINITY;
                if (leftTime !== rightTime) {
                    return leftTime - rightTime;
                }
            }

            return left.index - right.index;
        });
        const sortedAssociations = associationsWithIndex.map((entry) => entry.association);

        clearNodeChildren(container);
        container.className = "detail-grid";
        const locationEditForm = buildLocationEditForm(location);
        const locationMiniMapNode = buildLocationMiniMap(location, inferLocationCoordinates(location));
        const saveLocationButton = createButtonNode("Save", "primary-button", null, {
            type: "submit",
            attrs: { form: locationEditForm.id },
        });

        container.appendChild(createNode("article", {
            className: "subpanel",
            children: [
                createNode("div", {
                    className: "panel-heading",
                    children: [
                        createNode("h3", { text: "Location Details" }),
                        createNode("div", {
                            className: "list-actions",
                            children: [
                                saveLocationButton,
                                createButtonNode("Delete", "danger-button", async () => {
                                    await actions.deleteLocation(location.id);
                                }),
                            ],
                        }),
                    ],
                }),
                createNode("div", {
                    className: "location-details-layout",
                    children: [locationEditForm, locationMiniMapNode],
                }),
            ],
        }));

        const associatedEntitiesPanel = createNode("article", {
            className: "subpanel",
            children: [
                createNode("div", {
                    className: "panel-heading",
                    children: [createNode("h3", { text: "Associated Entities" })],
                }),
            ],
        });

        const associationGroups = [
            { entityType: "person", title: "Members", emptyText: "No members at this location." },
            { entityType: "social_circle", title: "Circles", emptyText: "No circles at this location." },
            { entityType: "event", title: "Events", emptyText: "No events at this location." },
            { entityType: "brand", title: "Brands", emptyText: "No brands at this location." },
        ].map((group) => ({
            ...group,
            associations: sortedAssociations.filter((association) => association.entity_type === group.entityType),
        }));
        const knownEntityTypes = new Set(associationGroups.map((group) => group.entityType));
        const otherAssociations = sortedAssociations.filter((association) => !knownEntityTypes.has(association.entity_type));
        if (otherAssociations.length) {
            associationGroups.push({
                title: "Other",
                emptyText: "No other associations.",
                associations: otherAssociations,
            });
        }

        associationGroups.forEach((group) => {
            const section = createNode("section", { className: "association-group" });
            const assignFormUi = group.entityType
                ? wrapCollapsible("+ Assign", buildLocationAssociationForm(location, group.entityType, associations))
                : null;
            section.appendChild(createNode("div", {
                className: "panel-heading",
                children: [
                    createNode("h4", { text: group.title }),
                    ...(assignFormUi ? [assignFormUi.trigger] : []),
                ],
            }));
            if (assignFormUi) {
                section.appendChild(assignFormUi.wrapper);
            }

            const associationsList = createNode("div", { className: "list" });
            renderSimpleList(
                associationsList,
                group.associations,
                (association) => {
                    const entity = resolveAssociatedEntity(association);
                    if (!entity) {
                        return createListItem(`Unknown #${association.entity_id}`, association.entity_type);
                    }

                    const actionsNode = createNode("div", { className: "list-actions" });
                    actionsNode.addEventListener("click", (event) => event.stopPropagation());
                    const identity = [];
                    let leadingNode = null;
                    if (association.entity_type === "person" && entity.person) {
                        const faceId = caches.personImmichFaceLink.get(entity.person.id)?.identity?.id || null;
                        leadingNode = createPersonAvatar(entity.title, faceId, actions.resolveImmichFaceImageUrl);
                        identity.push(
                            createPersonAvatar(entity.title, faceId, actions.resolveImmichFaceImageUrl),
                            createNode("span", { text: entity.title }),
                        );
                    } else {
                        identity.push(createNode("span", { text: entity.title }));
                    }
                    const editor = createAssociationEditForm(
                        association,
                        identity,
                        (dateRange) => actions.updateLocationAssociationDates(
                            location.id,
                            association.entity_type,
                            association.entity_id,
                            dateRange,
                        )
                    );
                    actionsNode.appendChild(editor.editButton);
                    actionsNode.appendChild(createButtonNode("Remove", "danger-button", async () => {
                        await removeLocationAssociation(location.id, association);
                    }));

                    const isEvent = entity.section === "events" && entity.event;
                    const associationDateRange = associationDateRangeLabel(association.start_date, association.end_date);
                    const item = isEvent
                        ? createEventCard(entity.event)
                        : createListItem(
                            entity.title,
                            [
                                ...(association.entity_type === "person" ? [] : [entity.subtitle]),
                                associationDateRange,
                            ]
                                .filter(Boolean)
                                .join(" · "),
                            actionsNode,
                            leadingNode,
                        );
                    if (isEvent) {
                        const eventRow = item.querySelector(".list-item__row");
                        const participantNode = eventRow?.querySelector(".dashboard-participants");
                        const eventActions = createNode("div", { className: "event-association-actions" });
                        if (participantNode) {
                            eventActions.appendChild(participantNode);
                        }
                        eventActions.appendChild(actionsNode);
                        eventRow?.appendChild(eventActions);
                        const rangeLabel = associationDateRangeLabel(association.start_date, association.end_date);
                        if (rangeLabel) {
                            item.appendChild(createNode("p", {
                                className: "muted association-card__date-range",
                                text: rangeLabel,
                            }));
                        }
                    }
                    item.appendChild(editor.form);
                    if (!isAssociationActive(association)) {
                        item.classList.add("association-card--inactive");
                    }
                    bindEntityNavigation(item, entity.section, association.entity_id, entity.open);
                    return item;
                },
                group.emptyText
            );
            section.appendChild(associationsList);
            associatedEntitiesPanel.appendChild(section);
        });
        container.appendChild(associatedEntitiesPanel);
        if (immichConfigured) {
            container.appendChild(buildImmichGallerySection(immichGalleryItems, async () => {
                await actions.refreshImmichLocationGallery(location.id);
            }, locationRadius, isImmichGalleryLoading));
        }
    }

    function renderLocations() {
        const list = document.getElementById("locations-list");
        if (!list) {
            return;
        }

        const filteredLocations = filtered(
            "locations",
            state.data.locations || [],
            (location) => location.label,
            (location) => location.location,
            (location) => location.location_type
        );
        const memberCounts = state.sorts.locations === "members"
            ? new Map(filteredLocations.map((location) => {
                const associations = caches.locationAssociations.get(location.id) || location.associations || [];
                const count = new Set(associations
                    .filter((association) => association.entity_type === "person")
                    .map((association) => Number(association.entity_id))
                    .filter(Number.isInteger)).size;
                return [location.id, count];
            }))
            : new Map();
        const sortedLocations = sortItems("locations", filteredLocations, {
            name: (left, right) => displayLocationLabel(left).localeCompare(
                displayLocationLabel(right),
                undefined,
                { sensitivity: "base" }
            ),
            members: (left, right) => {
                return memberCounts.get(left.id) - memberCounts.get(right.id)
                    || displayLocationLabel(left).localeCompare(displayLocationLabel(right), undefined, { sensitivity: "base" });
            },
            type: (left, right) => {
                const leftType = String(left.location_type || "");
                const rightType = String(right.location_type || "");
                return leftType.localeCompare(rightType, undefined, { sensitivity: "base" })
                    || displayLocationLabel(left).localeCompare(displayLocationLabel(right), undefined, { sensitivity: "base" });
            },
            radius: (left, right) => {
                const leftRadius = Number(left.radius ?? 50);
                const rightRadius = Number(right.radius ?? 50);
                return leftRadius - rightRadius
                    || displayLocationLabel(left).localeCompare(displayLocationLabel(right), undefined, { sensitivity: "base" });
            },
        });

        clearNodeChildren(list);
        renderSimpleList(
            list,
            sortedLocations,
            (location) => {
                const subtitle = location.location_type ? `${location.location_type} • ${location.location}` : location.location;
                const item = createListItem(displayLocationLabel(location), subtitle);
                const associations = caches.locationAssociations.get(location.id) || location.associations || [];
                const associatedPeople = associations
                    .filter((association) => association.entity_type === "person")
                    .map((association) => ({ person_id: association.entity_id }));
                const avatarRow = createAssociatedPeopleAvatarRow(associatedPeople);
                if (avatarRow) {
                    item.appendChild(avatarRow);
                }
                if (state.selected.locationId === location.id) {
                    item.classList.add("active");
                }
                bindEntityNavigation(item, "locations", location.id, async () => {
                    await actions.selectLocation(location.id);
                });
                return item;
            },
            "No locations yet"
        );

        renderLocationDetail();
    }

    function attachFormHandler() {
        const locationForm = document.getElementById("location-form");
        if (!locationForm) {
            return;
        }

        const typeSelect = locationForm.querySelector("select[name='location_type']");
        if (typeSelect) {
            clearNodeChildren(typeSelect);
            getLocationTypeOptions().forEach((option) => {
                typeSelect.appendChild(createNode("option", {
                    text: option.label,
                    attrs: { value: option.value },
                }));
            });
            typeSelect.disabled = !(state.data.typeLists.locationTypes || []).length;
        }

        if (locationForm.dataset.bound === "true") {
            return;
        }

        locationForm.dataset.bound = "true";
        locationForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            const payload = createFormDataObject(locationForm);
            if (payload.label === "") {
                payload.label = null;
            }
            if (payload.location_type === "") {
                payload.location_type = null;
            }
            await actions.createLocation(payload);
        });
    }

    return {
        renderLocations: () => {
            renderLocations();
            attachFormHandler();
        },
    };
}
