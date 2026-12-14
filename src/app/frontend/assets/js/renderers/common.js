import { clearNodeChildren, createEmptyStateNode, createNode } from "../dom.js";
import { formatDateTime } from "../ui.js";
import { createPersonAvatar } from "../avatar.js";

export function createRenderCommon({ state, refs, caches, actions, isPersonAliveAtDate }) {
    function filtered(section, items, ...extractors) {
        const needle = (state.filters[section] || "").trim().toLowerCase();
        if (!needle) {
            return items;
        }

        return items.filter((item) => {
            return extractors.some((extract) => {
                const value = extract(item);
                return String(value || "").toLowerCase().includes(needle);
            });
        });
    }

    function sortItems(section, items, comparators) {
        const comparator = comparators[state.sorts[section]];
        if (!comparator) {
            return items;
        }
        const direction = state.sortDirections[section] === "desc" ? -1 : 1;
        return [...items].sort((left, right) => comparator(left, right, direction) * direction);
    }

    function nameOfPerson(personId) {
        const person = state.data.people.find((entry) => entry.id === personId);
        if (!person) {
            return `Person #${personId}`;
        }
        return `${person.first_name} ${person.last_name || ""}`.trim();
    }

    function selectedPerson() {
        return state.data.people.find((entry) => entry.id === state.selected.personId) || null;
    }

    function selectedCircle() {
        return state.data.circles.find((entry) => entry.id === state.selected.circleId) || null;
    }

    function selectedEvent() {
        return state.data.events.find((entry) => entry.id === state.selected.eventId) || null;
    }

    function setAuthShell() {
        const isAuthenticated = Boolean(state.token);
        refs.authPanel.classList.toggle("hidden", isAuthenticated);
        refs.navigationPanel.classList.toggle("hidden", !isAuthenticated);
        refs.contentPanel.classList.toggle("hidden", !isAuthenticated);
        refs.logoutButton.classList.toggle("hidden", !isAuthenticated);
        refs.userEmail.innerText = state.email || "-";

        const countBySection = {
            people: state.data.people.length,
            circles: state.data.circles.length,
            brands: state.data.brands.length,
            events: state.data.events.length,
            tags: state.data.tags.length,
            locations: state.data.locations.length,
            types: Object.values(state.data.typeLists || {}).reduce((total, items) => total + items.length, 0),
        };

        document.querySelectorAll(".nav-button").forEach((node) => {
            node.classList.toggle("active", node.dataset.section === state.activeSection);
            const section = node.dataset.section;
            if (countBySection[section] !== undefined) {
                node.innerText = `${node.dataset.label || node.innerText.split(" (")[0]} (${countBySection[section]})`;
            }
        });

        document.querySelectorAll(".view-section").forEach((node) => {
            node.classList.toggle("active", node.id === `section-${state.activeSection}`);
        });

        document.querySelectorAll("[data-filter-section]").forEach((inputNode) => {
            const section = inputNode.dataset.filterSection;
            if (!section) {
                return;
            }
            if (inputNode.value !== (state.filters[section] || "")) {
                inputNode.value = state.filters[section] || "";
            }
        });
        document.querySelectorAll("[data-sort-section]").forEach((selectNode) => {
            const section = selectNode.dataset.sortSection;
            if (section && selectNode.value !== state.sorts[section]) {
                selectNode.value = state.sorts[section] || "";
            }
        });
        document.querySelectorAll("[data-sort-direction-section]").forEach((button) => {
            const section = button.dataset.sortDirectionSection;
            if (!section || state.sortDirections[section] === undefined) {
                return;
            }
            const nextDirection = state.sortDirections[section] === "desc" ? "ascending" : "descending";
            button.textContent = state.sortDirections[section] === "desc" ? "↓" : "↑";
            button.setAttribute("aria-label", `Switch to ${nextDirection} order`);
            button.title = `Switch to ${nextDirection} order`;
        });
    }

    function showToast(message, isError = false) {
        if (!refs || !refs.toast) return;
        refs.toast.innerText = message;
        refs.toast.style.background = isError
            ? "var(--toast-error-bg)"
            : "var(--toast-bg)";
        refs.toast.classList.add("visible");
        window.clearTimeout(showToast.timeoutId);
        showToast.timeoutId = window.setTimeout(() => {
            refs.toast.classList.remove("visible");
        }, 2600);
    }

    function renderSimpleList(targetNode, items, renderItem, emptyMessage) {
        clearNodeChildren(targetNode);

        if (!items.length) {
            targetNode.appendChild(createEmptyStateNode(emptyMessage));
            return;
        }

        items.forEach((item) => {
            targetNode.appendChild(renderItem(item));
        });
    }

    function createMetricCard(label, value) {
        return createNode("article", {
            className: "metric-card",
            children: [
                createNode("span", { className: "muted", text: label }),
                createNode("strong", { text: value }),
            ],
        });
    }

    function createListItem(title, subtitle, actionsNode, leadingNode) {
        const subtitleNode = subtitle instanceof Node
            ? subtitle
            : createNode("p", { className: "muted", text: subtitle || "" });
        const textBlock = createNode("div", {
            className: "list-item__text",
            children: [
                createNode("h4", { text: title }),
                subtitleNode,
            ],
        });

        const mainChildren = [];
        if (leadingNode) {
            mainChildren.push(leadingNode);
        }
        mainChildren.push(textBlock);

        const rowChildren = [
            createNode("div", {
                className: "list-item__main",
                children: mainChildren,
            }),
        ];

        if (actionsNode) {
            rowChildren.push(actionsNode);
        }

        return createNode("div", {
            className: "list-item",
            children: [
                createNode("div", {
                    className: "list-item__row",
                    children: rowChildren,
                }),
            ],
        });
    }

    function createAssociatedPeopleAvatarRow(peopleReferences) {
        const peopleById = new Map((state.data.people || []).map((person) => [Number(person.id), person]));
        const personIds = [...new Set((peopleReferences || []).map((reference) => {
            const rawId = typeof reference === "object"
                ? reference.person_id ?? reference.personId ?? reference.id
                : reference;
            const personId = Number(rawId);
            return Number.isInteger(personId) && personId > 0 ? personId : null;
        }).filter(Boolean))];
        const people = personIds.map((personId) => peopleById.get(personId)).filter(Boolean);
        if (!people.length) {
            return null;
        }

        const row = createNode("div", { className: "entity-avatar-row" });
        people.forEach((person) => {
            const name = `${person.first_name || ""} ${person.last_name || ""}`.trim();
            const faceId = caches.personImmichFaceLink.get(person.id)?.identity?.id || null;
            const avatar = createPersonAvatar(name, faceId, actions?.resolveImmichFaceImageUrl);
            avatar.classList.add("entity-avatar-row__avatar");
            row.appendChild(avatar);
        });
        return row;
    }

    function createEventCard(event) {
        const eventParticipants = (caches.topology.eventParticipantsByEventId.get(event.id)
            || caches.eventParticipants.get(event.id)
            || []);

        let participantNode = null;
        if (eventParticipants.length) {
            const wrapper = createNode("div", { className: "dashboard-participants" });
            const visibleParticipants = eventParticipants.slice(0, 5);

            visibleParticipants.forEach((participant) => {
                const person = state.data.people.find((entry) => entry.id === participant.person_id);
                const label = person
                    ? `${person.first_name} ${person.last_name || ""}`.trim()
                    : `Person #${participant.person_id}`;
                const faceId = caches.personImmichFaceLink.get(participant.person_id)?.identity?.id || null;
                const avatar = createPersonAvatar(label, faceId, actions?.resolveImmichFaceImageUrl, "dashboard-avatar");
                wrapper.appendChild(avatar);
            });

            if (eventParticipants.length > visibleParticipants.length) {
                wrapper.appendChild(createNode("span", {
                    className: "dashboard-avatar dashboard-avatar--more",
                    text: `+${eventParticipants.length - visibleParticipants.length}`,
                    attrs: { title: `${eventParticipants.length} participants` },
                }));
            }

            participantNode = wrapper;
        }

        return createListItem(
            event.title || `Event #${event.id}`,
            formatDateTime(event.date),
            participantNode
        );
    }

    return {
        caches,
        filtered,
        sortItems,
        nameOfPerson,
        selectedPerson,
        selectedCircle,
        selectedEvent,
        setAuthShell,
        showToast,
        renderSimpleList,
        createMetricCard,
        createListItem,
        createAssociatedPeopleAvatarRow,
        createEventCard,
        isPersonAliveAtDate,
    };
}
