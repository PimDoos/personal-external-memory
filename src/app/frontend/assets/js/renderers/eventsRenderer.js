import { createButtonNode, clearNodeChildren, createNode, createSelectNode, createFormDataObject, withButtonLoading, wrapCollapsible } from "../dom.js";
import { formatDateTime, toLocalDateTimeInputValue, toIsoDateTime } from "../ui.js";
import { createCombobox } from "../combobox.js";
import { createPersonAvatar } from "../avatar.js";
import {
    associationDateRangeLabel,
    createAssociationDateEditor,
    createAssociationDateFields,
    isAssociationActive,
    sortAssociationsByActivity,
} from "../associationDates.js";

export function createEventsRenderer({ state, caches, actions, common }) {
    const {
        filtered,
        sortItems,
        nameOfPerson,
        selectedEvent,
        createListItem,
        createAssociatedPeopleAvatarRow,
        renderSimpleList,
        isPersonAliveAtDate,
    } = common;

    function hasImmichIntegrationConfigured() {
        const settings = state.data.userSettings || {};
        const apiKey = String(settings.immich_api_key || "").trim();
        const baseUrl = String(settings.immich_base_url || "").trim();
        return Boolean(apiKey && baseUrl);
    }

    function displayEventLabel(event) {
        return event.title || `Event #${event.id}`;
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

    function comparePeopleByFirstName(left, right) {
        const firstNameDelta = String(left.first_name || "").localeCompare(String(right.first_name || ""), undefined, { sensitivity: "base" });
        if (firstNameDelta !== 0) {
            return firstNameDelta;
        }
        return String(left.last_name || "").localeCompare(String(right.last_name || ""), undefined, { sensitivity: "base" });
    }

    function getEventStartTimestamp(event) {
        const date = event.start_time || event.date;
        if (!date) {
            return Number.POSITIVE_INFINITY;
        }
        const timestamp = new Date(date).getTime();
        return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY;
    }

    function bindEntityNavigation(item, section, entityId, onPrimaryOpen) {
        item.addEventListener("click", async (eventObj) => {
            if (eventObj.metaKey || eventObj.ctrlKey) {
                eventObj.preventDefault();
                actions.openViewInNewTab(section, entityId);
                return;
            }
            await onPrimaryOpen();
        });

        item.addEventListener("auxclick", (eventObj) => {
            if (eventObj.button !== 1) {
                return;
            }
            eventObj.preventDefault();
            actions.openViewInNewTab(section, entityId);
        });
    }

    function buildEventEditForm(event) {
        const form = createNode("form", {
            className: "form-grid compact-form event-form--detail",
            attrs: { id: `event-edit-${event.id}` },
        });
        const titleInput = createNode("input", {
            value: event.title || "",
            attrs: { name: "title", placeholder: "Birthday dinner, launch party" },
        });
        const eventTypes = state.data.typeLists.eventTypes || [];
        const eventTypeSelect = createSelectNode(
            [{ value: "", label: "No type" }, ...eventTypes.map((entry) => ({ value: entry.name, label: entry.name }))],
            event.event_type || "",
            { name: "event_type" }
        );
        const startInput = createNode("input", {
            value: toLocalDateTimeInputValue(event.start_time),
            attrs: { name: "start_time", type: "datetime-local" },
        });
        const endInput = createNode("input", {
            value: toLocalDateTimeInputValue(event.end_time),
            attrs: { name: "end_time", type: "datetime-local" },
        });
        const notesInput = createNode("textarea", {
            value: event.notes || "",
            attrs: { name: "notes", rows: "3" },
        });

        form.appendChild(createNode("label", {
            className: "event-form__title",
            children: [createNode("span", { text: "Title" }), titleInput],
        }));
        form.appendChild(createNode("label", {
            className: "event-form__type",
            children: [createNode("span", { text: "Type" }), eventTypeSelect],
        }));
        form.appendChild(createNode("label", {
            className: "event-form__start",
            children: [createNode("span", { text: "Start" }), startInput],
        }));
        form.appendChild(createNode("label", {
            className: "event-form__end",
            children: [createNode("span", { text: "End" }), endInput],
        }));
        form.appendChild(createNode("label", {
            className: "event-form__notes",
            children: [createNode("span", { text: "Notes" }), notesInput],
        }));

        form.addEventListener("submit", async (eventObj) => {
            eventObj.preventDefault();
            await withButtonLoading(eventObj.submitter, async () => {
                const payload = createFormDataObject(form);
                if (payload.start_time) {
                    payload.start_time = toIsoDateTime(payload.start_time);
                } else {
                    payload.start_time = null;
                }
                if (payload.end_time) {
                    payload.end_time = toIsoDateTime(payload.end_time);
                } else {
                    payload.end_time = null;
                }
                if (payload.title === "") {
                    payload.title = null;
                }
                if (payload.event_type === "") {
                    payload.event_type = null;
                }
                if (payload.notes === "") {
                    payload.notes = null;
                }
                payload.date = payload.start_time || payload.end_time || event.date;
                await actions.updateEvent(event.id, payload);
            });
        });

        return form;
    }

    function buildCreateLocationForm(eventId) {
        const form = createNode("form", { className: "stack compact-form" });
        const labelInput = createNode("input", {
            attrs: { name: "label", placeholder: "Optional label" },
        });
        const typeInput = createSelectNode(
            getLocationTypeOptions(),
            getLocationTypeOptions()[0]?.value || "",
            { name: "location_type", required: true, disabled: !(state.data.typeLists.locationTypes || []).length }
        );
        const locationInput = createNode("input", {
            attrs: { name: "location", required: true, placeholder: "Full address or coordinates" },
        });

        form.appendChild(createNode("label", { children: [createNode("span", { text: "Location" }), locationInput] }));
        form.appendChild(createNode("label", { children: [createNode("span", { text: "Type" }), typeInput] }));
        form.appendChild(createNode("label", { children: [createNode("span", { text: "Optional label" }), labelInput] }));
        form.appendChild(createAssociationDateFields());
        form.appendChild(createButtonNode("Add location", "primary-button", null, { type: "submit" }));

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const payload = createFormDataObject(form);
            if (payload.label === "") {
                payload.label = null;
            }
            if (payload.location_type === "") {
                payload.location_type = null;
            }
            await actions.createLocationForEvent(eventId, payload);
            form.reset();
            typeInput.value = getLocationTypeOptions()[0]?.value || "";
        });

        return form;
    }

    function buildAssignLocationForm(eventId, assignedLocations) {
        const availableLocations = state.data.locations.filter(
            (location) => !assignedLocations.some((assigned) => assigned.id === location.id)
        );
        const options = availableLocations.length
            ? availableLocations.map((location) => ({
                value: location.id,
                label: location.location_type
                    ? `${displayLocationLabel(location)} (${location.location_type})`
                    : displayLocationLabel(location),
            }))
            : [{ value: "", label: "No available locations" }];

        const form = createNode("form", { className: "inline-form" });
        form.appendChild(createCombobox(options, "", {
            name: "location_id",
            placeholder: availableLocations.length ? "Search locations…" : "No available locations",
            disabled: !availableLocations.length,
        }));
        form.appendChild(createAssociationDateFields());
        form.appendChild(createButtonNode("Assign", "primary-button", null, { type: "submit", disabled: !availableLocations.length }));

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const payload = createFormDataObject(form);
            if (!payload.location_id) {
                return;
            }
            await actions.associateLocationToEvent(Number(payload.location_id), eventId, {
                start_date: payload.start_date || null,
                end_date: payload.end_date || null,
            });
        });

        return form;
    }

    function buildEventLocationsPanel(event) {
        const locations = caches.eventLocations.get(event.id) || [];
        const panel = createNode("section", { className: "subpanel" });
        const addUi = wrapCollapsible("+ Add", buildCreateLocationForm(event.id));
        const assignUi = wrapCollapsible("+ Assign", buildAssignLocationForm(event.id, locations));
        panel.appendChild(createNode("div", {
            className: "panel-heading",
            children: [
                createNode("h3", { text: "Locations" }),
                createNode("div", { className: "list-actions", children: [addUi.trigger, assignUi.trigger] }),
            ],
        }));
        panel.appendChild(addUi.wrapper);
        panel.appendChild(assignUi.wrapper);

        const list = createNode("div", { className: "list" });
        renderSimpleList(
            list,
            sortAssociationsByActivity(locations),
            (location) => {
                const subtitle = [
                    location.location_type || "",
                    location.location || "",
                    associationDateRangeLabel(location.start_date, location.end_date),
                ].filter(Boolean).join(" · ");
                const actionsNode = createNode("div", { className: "list-actions" });
                actionsNode.addEventListener("click", (e) => e.stopPropagation());
                const dateEditor = createAssociationDateEditor(location, (dateRange) => (
                    actions.updateLocationAssociationDates(location.id, "event", event.id, dateRange)
                ));
                actionsNode.appendChild(dateEditor.editButton);
                actionsNode.appendChild(dateEditor.form);
                actionsNode.appendChild(createButtonNode("Remove", "danger-button", async () => {
                    await actions.removeLocationFromEvent(location.id, event.id);
                }));
                const item = createListItem(displayLocationLabel(location), subtitle, actionsNode);
                if (!isAssociationActive(location)) {
                    item.classList.add("association-card--inactive");
                }
                item.classList.add("clickable");
                item.addEventListener("click", async () => {
                    state.activeSection = "locations";
                    await actions.selectLocation(location.id);
                });
                return item;
            },
            "No locations yet."
        );
        panel.appendChild(list);
        return panel;
    }

    function buildImmichGallerySection(items, onRefresh) {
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
        if (!items.length) {
            grid.appendChild(createNode("p", {
                className: "muted immich-gallery__empty",
                text: "No photos found for this event date window.",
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

    function renderEventDetail() {
        const panel = document.getElementById("event-detail-panel");
        const sidebarForm = document.getElementById("event-form");
        const container = document.getElementById("event-detail");
        const event = selectedEvent();
        const mode = state.sidebar.events;

        if (mode === "hidden") {
            panel.classList.add("hidden");
            sidebarForm.classList.add("hidden");
            container.classList.add("hidden");
            return;
        }

        panel.classList.remove("hidden");
        const createTypeSelect = sidebarForm.querySelector("select[name='event_type']");
        if (createTypeSelect) {
            const selectedValue = createTypeSelect.value;
            clearNodeChildren(createTypeSelect);
            createTypeSelect.appendChild(createNode("option", { text: "No type", attrs: { value: "" } }));
            (state.data.typeLists.eventTypes || []).forEach((entry) => {
                createTypeSelect.appendChild(createNode("option", { text: entry.name, attrs: { value: entry.name } }));
            });
            createTypeSelect.value = selectedValue;
        }

        if (mode === "create") {
            sidebarForm.classList.remove("hidden");
            container.classList.add("hidden");
            return;
        }

        sidebarForm.classList.add("hidden");
        container.classList.remove("hidden");

        if (!event) {
            panel.classList.add("hidden");
            return;
        }

        clearNodeChildren(container);
        container.className = "detail-grid";

        const participants = caches.eventParticipants.get(event.id) || [];
        const immichGalleryItems = caches.immichEventGallery.get(event.id) || [];
        const immichConfigured = hasImmichIntegrationConfigured();
        const participantIds = participants.map((participant) => participant.person_id);
        const availablePeople = state.data.people
            .filter((person) => !participantIds.includes(person.id))
            .sort(comparePeopleByFirstName);

        const eventEditForm = buildEventEditForm(event);
        const saveEventButton = createButtonNode("Save", "primary-button", null, {
            type: "submit",
            attrs: { form: eventEditForm.id },
        });

        container.appendChild(createNode("article", {
            className: "subpanel",
            children: [
                createNode("div", {
                    className: "panel-heading",
                    children: [
                        createNode("h3", { text: "Event Details" }),
                        createNode("div", {
                            className: "list-actions",
                            children: [
                                saveEventButton,
                                createButtonNode("Delete", "danger-button", async () => {
                                    await actions.deleteEvent(event.id);
                                }),
                            ],
                        }),
                    ],
                }),
                eventEditForm,
                createNode("p", { className: "muted", text: formatDateTime(event.date) }),
            ],
        }));
        container.appendChild(buildEventLocationsPanel(event));
        if (immichConfigured) {
            container.appendChild(buildImmichGallerySection(immichGalleryItems, async () => {
                await actions.refreshImmichEventGallery(event.id);
            }));
        }

        const section = createNode("section", { className: "subpanel" });
        const form = createNode("form", { className: "inline-form" });

        const options = availablePeople.map((person) => ({ value: person.id, label: nameOfPerson(person.id) }));

        // Prefill the combobox with the person representing the current user
        // if one is configured and that person is not already a participant.
        const mePersonId = state.data.userSettings?.me_person_id || null;
        const initialPersonValue = (mePersonId && availablePeople.some((p) => p.id === mePersonId)) ? mePersonId : "";
        const personSelect = createCombobox(options, initialPersonValue, {
            name: "person_id",
            placeholder: availablePeople.length ? "Search people…" : "No available people",
            disabled: !availablePeople.length,
        });
        // Ensure form.reset() will return to the initial prefilling value
        if (initialPersonValue) {
            const hidden = personSelect.querySelector("input[type=hidden]");
            if (hidden) hidden.defaultValue = String(initialPersonValue);
        }
        const roleOptions = [{ value: "", label: "No role" }]
            .concat((state.data.typeLists.eventParticipantRoleTypes || []).map((entry) => ({ value: entry.name, label: entry.name })));
        const roleInput = createSelectNode(roleOptions, "", { name: "role" });

        form.appendChild(personSelect);
        form.appendChild(roleInput);
        form.appendChild(createButtonNode("Add participant", "primary-button", null, {
            type: "submit",
            disabled: !availablePeople.length,
        }));

        form.addEventListener("submit", async (eventObj) => {
            eventObj.preventDefault();
            const values = createFormDataObject(form);
            if (!values.person_id) {
                return;
            }
            await actions.addEventParticipant(event.id, Number(values.person_id), values.role || undefined);
            form.reset();
        });

        const { wrapper: formWrapper, trigger: formTrigger } = wrapCollapsible("+ Add", form);
        section.appendChild(createNode("div", { className: "panel-heading", children: [createNode("h3", { text: "Participants" }), formTrigger] }));
        section.appendChild(formWrapper);

        const list = createNode("div", { className: "list" });
        renderSimpleList(
            list,
            participants,
            (participant) => {
                const actionsNode = createNode("div", { className: "list-actions" });
                actionsNode.addEventListener("mousedown", (eventObj) => {
                    eventObj.stopPropagation();
                });
                actionsNode.addEventListener("click", (eventObj) => {
                    eventObj.stopPropagation();
                });
                const roleSelectOptions = [{ value: "", label: "No role" }]
                    .concat((state.data.typeLists.eventParticipantRoleTypes || []).map((entry) => ({ value: entry.name, label: entry.name })));
                const roleSelect = createSelectNode(roleSelectOptions, participant.role || "", { name: "role" });
                roleSelect.addEventListener("click", (eventObj) => {
                    eventObj.stopPropagation();
                });
                const setRoleButton = createButtonNode("Set role", "secondary-button", async () => {
                    await actions.changeEventRole(event.id, participant.person_id, roleSelect.value || "");
                });
                actionsNode.appendChild(roleSelect);
                actionsNode.appendChild(setRoleButton);
                actionsNode.appendChild(createButtonNode("Remove", "danger-button", async () => {
                    await actions.removeEventParticipant(event.id, participant.person_id);
                }));
                const participantName = nameOfPerson(participant.person_id);
                const faceId = caches.personImmichFaceLink.get(participant.person_id)?.identity?.id || null;
                const avatar = createPersonAvatar(participantName, faceId, actions.resolveImmichFaceImageUrl);
                const item = createListItem(participantName, participant.role || "No role", actionsNode, avatar);
                bindEntityNavigation(item, "people", participant.person_id, async () => {
                    await actions.openPersonFromContext(participant.person_id);
                });
                return item;
            },
            "No participants yet."
        );
        section.appendChild(list);
        container.appendChild(section);

        const circlesSection = createNode("section", { className: "subpanel" });
        const associatedCircles = caches.eventCircles.get(event.id) || [];
        const availableCircles = state.data.circles.filter(
            (circle) => !associatedCircles.some((assoc) => assoc.id === circle.id)
        );

        const circlesForm = createNode("form", { className: "inline-form" });
        const circleOptions = availableCircles.length
            ? availableCircles.map((circle) => ({ value: circle.id, label: circle.name }))
            : [{ value: "", label: "No available circles" }];

        const circleSelect = createSelectNode(circleOptions, "", {
            name: "circle_id",
            disabled: !availableCircles.length,
        });
        circlesForm.appendChild(circleSelect);
        circlesForm.appendChild(createButtonNode("Associate", "primary-button", null, {
            type: "submit",
            disabled: !availableCircles.length,
        }));

        circlesForm.addEventListener("submit", async (eventObj) => {
            eventObj.preventDefault();
            const values = createFormDataObject(circlesForm);
            if (!values.circle_id) return;
            await actions.associateCircleToEvent(Number(values.circle_id), event.id);
            circlesForm.reset();
        });

        const { wrapper: circleFormWrapper, trigger: circleFormTrigger } = wrapCollapsible("+ Associate", circlesForm);
        circlesSection.appendChild(
            createNode("div", {
                className: "panel-heading",
                children: [createNode("h3", { text: "Associated Circles" }), circleFormTrigger],
            })
        );
        circlesSection.appendChild(circleFormWrapper);

        const circlesList = createNode("div", { className: "list" });
        renderSimpleList(
            circlesList,
            associatedCircles,
            (circle) => {
                const actionsNode = createNode("div", { className: "list-actions" });
                const circleMembers = caches.circleMembers.get(circle.id) || [];
                // Filter members to only those who were alive at the event time
                const eventStartTime = event.start_time || event.date;
                const aliveMembers = circleMembers.filter((personId) => {
                    const person = state.data.people.find((p) => p.id === personId);
                    return person && isPersonAliveAtDate(person, eventStartTime);
                });
                const addMembersButton = createButtonNode("+ Add members as participant", "secondary-button", async () => {
                    if (aliveMembers.length > 0) {
                        await actions.addEventParticipantsBulk(event.id, aliveMembers, undefined);
                    } else if (circleMembers.length > 0) {
                        // Some members exist but are not alive at event time
                        common.showToast("No members were alive at the event start time.");
                    } else {
                        // No members in circle at all
                        common.showToast("This circle has no members.");
                    }
                });
                actionsNode.appendChild(addMembersButton);
                actionsNode.appendChild(createButtonNode("Remove", "danger-button", async () => {
                    await actions.removeCircleFromEvent(circle.id, event.id);
                }));
                const item = createListItem(circle.name, circle.circle_type || "Social circle", actionsNode);
                bindEntityNavigation(item, "circles", circle.id, async () => {
                    state.activeSection = "circles";
                    await actions.selectCircle(circle.id);
                });
                return item;
            },
            "No associated circles."
        );
        circlesSection.appendChild(circlesList);
        container.appendChild(circlesSection);
    }

    function renderEvents() {
        const filteredEvents = filtered(
            "events",
            state.data.events,
            (event) => event.title,
            (event) => event.event_type,
            (event) => event.notes
        );
        const participantCounts = state.sorts.events === "participants"
            ? new Map(filteredEvents.map((event) => {
                const participants = caches.topology.eventParticipantsByEventId.get(event.id)
                    || caches.eventParticipants.get(event.id)
                    || event.participants
                    || [];
                const count = new Set(participants.map((participant) => Number(participant.person_id ?? participant))
                    .filter(Number.isInteger)).size;
                return [event.id, count];
            }))
            : new Map();
        const events = sortItems("events", filteredEvents, {
            name: (left, right) => displayEventLabel(left).localeCompare(
                displayEventLabel(right),
                undefined,
                { sensitivity: "base" }
            ),
            "start-date": (left, right) => getEventStartTimestamp(left) - getEventStartTimestamp(right),
            participants: (left, right) => {
                return participantCounts.get(left.id) - participantCounts.get(right.id)
                    || displayEventLabel(left).localeCompare(displayEventLabel(right), undefined, { sensitivity: "base" });
            },
        });

        const listNode = document.getElementById("events-list");
        clearNodeChildren(listNode);

        renderSimpleList(
            listNode,
            events,
            (event) => {
                const item = createListItem(displayEventLabel(event), formatDateTime(event.start_time || event.date));
                const participants = caches.topology.eventParticipantsByEventId.get(event.id)
                    || caches.eventParticipants.get(event.id)
                    || event.participants
                    || [];
                const avatarRow = createAssociatedPeopleAvatarRow(participants);
                if (avatarRow) {
                    item.appendChild(avatarRow);
                }
                if (state.selected.eventId === event.id) {
                    item.classList.add("active");
                }
                bindEntityNavigation(item, "events", event.id, async () => {
                    await actions.selectEvent(event.id);
                });
                return item;
            },
            "No events yet."
        );

        renderEventDetail();
    }

    return {
        renderEvents,
        renderEventDetail,
    };
}
