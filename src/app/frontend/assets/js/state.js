export const state = {
    token: window.localStorage.getItem("pem.accessToken") || "",
    refreshToken: window.localStorage.getItem("pem.refreshToken") || "",
    email: window.localStorage.getItem("pem.userEmail") || "",
    activeSection: "dashboard",
    calendarView: {
        year: new Date().getFullYear(),
        month: new Date().getMonth(),
    },
    filters: {
        people: "",
        circles: "",
        brands: "",
        events: "",
        tags: "",
        locations: "",
        types: "",
    },
    sorts: {
        people: "first-name",
        circles: "name",
        brands: "name",
        events: "start-date",
        locations: "name",
    },
    sortDirections: {
        people: "asc",
        circles: "asc",
        brands: "asc",
        events: "desc",
        locations: "asc",
    },
    selected: {
        personId: null,
        circleId: null,
        brandId: null,
        eventId: null,
        tagId: null,
        locationId: null,
    },
    mapView: {
        focusTarget: null,
        legendFilters: {
            person: true,
            brand: true,
            circle: true,
            eventOnly: true,
            fallback: true,
        },
    },
    topologyFilters: {
        entities: [],
        initialized: false,
    },
    sidebar: {
        people: "hidden",
        circles: "hidden",
        brands: "hidden",
        events: "hidden",
        tags: "hidden",
        locations: "hidden",
    },
    data: {
        people: [],
        circles: [],
        brands: [],
        events: [],
        tags: [],
        locations: [],
        typeLists: {
            contactInfoTypes: [],
            relationshipTypes: [],
            socialCircleTypes: [],
            eventTypes: [],
            eventParticipantRoleTypes: [],
            brandMembershipTypes: [],
            locationTypes: [],
        },
        userSettings: {
            me_person_id: null,
            immich_api_key: null,
            immich_base_url: null,
            immich_birthdate_sync_enabled: false,
            home_assistant_api_key: null,
            home_assistant_base_url: null,
            openid_linked: false,
        },
        auth: {
            openidEnabled: false,
            openidButtonText: "Sign in with SSO",
        },
        immich: {
            connectionMessage: "",
            syncMessage: "",
        },
    },
};

export function saveSession(token, email, refreshToken = "") {
    state.token = token;
    state.refreshToken = refreshToken || state.refreshToken || "";
    state.email = email;
    window.localStorage.setItem("pem.accessToken", token);
    window.localStorage.setItem("pem.userEmail", email);
    if (state.refreshToken) {
        window.localStorage.setItem("pem.refreshToken", state.refreshToken);
    } else {
        window.localStorage.removeItem("pem.refreshToken");
    }
}

export function clearSession() {
    state.token = "";
    state.refreshToken = "";
    state.email = "";
    state.selected.personId = null;
    state.selected.circleId = null;
    state.selected.brandId = null;
    state.selected.eventId = null;
    state.selected.tagId = null;
    state.selected.locationId = null;
    state.topologyFilters.entities = [];
    state.topologyFilters.initialized = false;
    state.data.userSettings = {
        me_person_id: null,
        immich_api_key: null,
        immich_base_url: null,
        home_assistant_api_key: null,
        home_assistant_base_url: null,
        openid_linked: false,
    };
    state.data.auth = {
        openidEnabled: false,
        openidButtonText: "Sign in with SSO",
    };
    state.data.immich = {
        connectionMessage: "",
        syncMessage: "",
    };
    Object.keys(state.sidebar).forEach((section) => {
        state.sidebar[section] = "hidden";
    });
    window.localStorage.removeItem("pem.accessToken");
    window.localStorage.removeItem("pem.refreshToken");
    window.localStorage.removeItem("pem.userEmail");
}