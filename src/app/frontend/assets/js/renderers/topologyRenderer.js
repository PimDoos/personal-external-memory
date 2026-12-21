import { createNode } from "../dom.js";
import { createPersonAvatar, getAvatarInitials, getEntityAvatarPalette } from "../avatar.js";
import { createCombobox } from "../combobox.js";

import { isAssociationActive } from "../associationDates.js";

const EDGE_COLORS = {
    relationship: "#c5483f",
    affiliation: "#3674cf",
    membership: "#2f9a6a",
    participation: "#8b5fc0",
    association: "#d18b32",
};

const SVG_NS = "http://www.w3.org/2000/svg";
const ENTITY_COLLECTIONS = {
    person: "people",
    circle: "circles",
    brand: "brands",
    event: "events",
    location: "locations",
};
const ENTITY_ORDER = ["person", "circle", "brand", "event", "location"];
const ENTITY_LABELS = {
    person: "Person",
    circle: "Social circle",
    brand: "Brand",
    event: "Event",
    location: "Location",
};

export function createTopologyRenderer({ state, caches, actions }) {
    const positions = new Map();
    const velocities = new Map();
    const pendingFaceImageLoads = new Map();
    const viewport = { scale: 1, tx: 0, ty: 0 };
    let animationFrameId = null;
    let handlersBound = false;
    let graphHandlersBound = false;
    let lastLayoutSignature = "";
    let renderFrameRef = null;
    let viewportGroupRef = null;
    let draggedNodeId = null;
    let hoveredNodeId = null;
    let activeGraphRef = null;
    let simulationBounds = { width: 1200, height: 700 };
    let simulationTickCount = 0;
    let renderedFilterItemsSignature = null;

    function relationEmoji(relationshipType) {
        const entry = (state.data.typeLists.relationshipTypes || []).find(
            (item) => String(item.name || "").toLowerCase() === String(relationshipType || "").toLowerCase()
        );
        return entry?.emoji || "";
    }

    function keyPair(idA, idB) {
        return idA < idB ? `${idA}__${idB}` : `${idB}__${idA}`;
    }

    function hashString(value) {
        let hash = 0;
        const text = String(value || "");
        for (let index = 0; index < text.length; index += 1) {
            hash = ((hash << 5) - hash) + text.charCodeAt(index);
            hash |= 0;
        }
        return Math.abs(hash);
    }

    function getNodeRadius(node) {
        if (!node) {
            return 16;
        }
        if (node.entity === "brand") {
            return 19;
        }
        if (node.entity === "circle") {
            return 22;
        }
        if (node.entity === "event" || node.entity === "location") {
            return 18;
        }
        return 16;
    }

    function getNodeClipPathId(node) {
        return `topology-avatar-clip-${String(node?.id || "").replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    }

    function scheduleFaceImageLoad(faceIdentityId) {
        const identityId = Number(faceIdentityId);
        if (!Number.isInteger(identityId) || identityId <= 0) {
            return;
        }
        if (
            caches.immichFaceAvatarBlobUrls.get(identityId)
            || caches.immichFaceAvatarFailedIdentityIds?.has(identityId)
            || pendingFaceImageLoads.has(identityId)
            || !actions?.resolveImmichFaceImageUrl
        ) {
            return;
        }

        const request = actions.resolveImmichFaceImageUrl(identityId)
            .catch(() => null)
            .finally(() => {
                pendingFaceImageLoads.delete(identityId);
                if (renderFrameRef) {
                    renderFrameRef();
                }
            });

        pendingFaceImageLoads.set(identityId, request);
    }

    function getNodeLabelLines(node) {
        if (!node) {
            return [];
        }

        if (Array.isArray(node.labelLines) && node.labelLines.length) {
            return node.labelLines;
        }

        return [node.label || ""];
    }

    function getNodeHitMetrics(node) {
        const radius = getNodeRadius(node);
        const labelLines = getNodeLabelLines(node);
        const lineHeight = 13;
        const labelTopOffset = radius + 18;
        const labelWidth = Math.max(
            radius * 2,
            ...labelLines.map((line) => Math.max(0, String(line || "").length * 7))
        );
        const labelHeight = Math.max(0, labelLines.length * lineHeight);
        const left = -Math.max(radius, labelWidth / 2) - 8;
        const right = Math.max(radius, labelWidth / 2) + 8;
        const top = -radius - 8;
        const bottom = Math.max(radius, labelTopOffset + labelHeight) + 8;

        return {
            radius,
            labelLines,
            lineHeight,
            labelTopOffset,
            labelWidth,
            labelHeight,
            left,
            right,
            top,
            bottom,
            collisionRadius: Math.sqrt(
                Math.max(radius, labelWidth / 2) ** 2 + Math.max(radius, labelTopOffset + labelHeight * 0.5) ** 2
            ),
        };
    }

    function getSvgPoint(event, svg) {
        const screenMatrix = svg.getScreenCTM();
        if (!screenMatrix) {
            return { x: 0, y: 0 };
        }

        const point = new DOMPoint(event.clientX, event.clientY);
        const svgPoint = point.matrixTransform(screenMatrix.inverse());
        return { x: svgPoint.x, y: svgPoint.y };
    }

    function getPointerWorldPosition(event, svg) {
        const matrix = viewportGroupRef?.getScreenCTM();
        if (!matrix) {
            const point = getSvgPoint(event, svg);
            return {
                x: (point.x - viewport.tx) / viewport.scale,
                y: (point.y - viewport.ty) / viewport.scale,
            };
        }

        const point = new DOMPoint(event.clientX, event.clientY);
        const worldPoint = point.matrixTransform(matrix.inverse());
        return { x: worldPoint.x, y: worldPoint.y };
    }

    function getPanDelta(currentPoint, lastPoint) {
        return {
            x: currentPoint.x - lastPoint.x,
            y: currentPoint.y - lastPoint.y,
        };
    }

    function findNodeGroup(target) {
        if (!target || typeof target.closest !== "function") {
            return null;
        }
        return target.closest(".topology-node");
    }

    function getGraphDimensions(nodeCount) {
        const safeCount = Math.max(1, nodeCount);
        const densityScale = Math.sqrt(safeCount);
        const width = Math.max(1200, Math.round(760 + (densityScale * 190)));
        const height = Math.max(700, Math.round(520 + (densityScale * 160)));
        return { width, height };
    }

    function getSimulationPadding(nodeCount) {
        return 32 + Math.min(64, Math.sqrt(Math.max(1, nodeCount)) * 6);
    }

    function scheduleSimulation(graph) {
        if (graph) {
            activeGraphRef = graph;
        }

        if (!activeGraphRef) {
            return;
        }

        if (animationFrameId !== null) {
            return;
        }

        simulationTickCount = 0;
        const animate = () => {
            if (!activeGraphRef) {
                animationFrameId = null;
                return;
            }

            simulationTickCount += 1;
            const kineticEnergy = stepSimulation(
                activeGraphRef.nodes,
                activeGraphRef.edges,
                simulationBounds.width,
                simulationBounds.height
            );
            if (renderFrameRef) {
                renderFrameRef();
            }

            const hasSignificantMotion = kineticEnergy > 0.2;
            const shouldContinue = draggedNodeId || hasSignificantMotion || simulationTickCount < 50;
            if (shouldContinue && simulationTickCount < 1000) {
                animationFrameId = window.requestAnimationFrame(animate);
                return;
            }

            animationFrameId = null;
        };

        animationFrameId = window.requestAnimationFrame(animate);
    }

    function distancePointToSegment(point, start, end) {
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const lengthSq = (dx * dx) + (dy * dy);
        if (!lengthSq) {
            const distX = point.x - start.x;
            const distY = point.y - start.y;
            return Math.sqrt((distX * distX) + (distY * distY));
        }

        const projection = Math.max(0, Math.min(1, (((point.x - start.x) * dx) + ((point.y - start.y) * dy)) / lengthSq));
        const closestX = start.x + (projection * dx);
        const closestY = start.y + (projection * dy);
        const offsetX = point.x - closestX;
        const offsetY = point.y - closestY;
        return Math.sqrt((offsetX * offsetX) + (offsetY * offsetY));
    }

    function computeEdgeGeometry(edge, positionsById, nodesById, allNodes) {
        const sourceNode = nodesById.get(edge.source);
        const targetNode = nodesById.get(edge.target);
        const source = positionsById.get(edge.source);
        const target = positionsById.get(edge.target);

        if (!sourceNode || !targetNode || !source || !target) {
            return null;
        }

        const dx = target.x - source.x;
        const dy = target.y - source.y;
        const distance = Math.max(Math.sqrt((dx * dx) + (dy * dy)), 1);
        const unitX = dx / distance;
        const unitY = dy / distance;
        const normalX = -unitY;
        const normalY = unitX;
        const sourceRadius = getNodeRadius(sourceNode);
        const targetRadius = getNodeRadius(targetNode);

        const start = {
            x: source.x + (unitX * sourceRadius),
            y: source.y + (unitY * sourceRadius),
        };
        const end = {
            x: target.x - (unitX * targetRadius),
            y: target.y - (unitY * targetRadius),
        };

        const midpoint = {
            x: (start.x + end.x) / 2,
            y: (start.y + end.y) / 2,
        };

        let curvature = 0;
        if (edge.type === "membership") {
            curvature = 18;
        } else if (edge.type === "affiliation") {
            curvature = 10;
        }

        const obstruction = allNodes.find((node) => {
            if (node.id === edge.source || node.id === edge.target) {
                return false;
            }
            const pos = positionsById.get(node.id);
            if (!pos) {
                return false;
            }
            return distancePointToSegment(pos, start, end) < (getNodeRadius(node) + 8);
        });

        if (obstruction) {
            const obstructionPos = positionsById.get(obstruction.id);
            const direction = ((midpoint.x - obstructionPos.x) * normalX) + ((midpoint.y - obstructionPos.y) * normalY) >= 0 ? 1 : -1;
            curvature += direction * (getNodeRadius(obstruction) + 18);
        }

        if (curvature === 0) {
            return {
                start,
                end,
                path: `M ${start.x} ${start.y} L ${end.x} ${end.y}`,
                labelPoint: midpoint,
            };
        }

        const control = {
            x: midpoint.x + (normalX * curvature),
            y: midpoint.y + (normalY * curvature),
        };

        return {
            start,
            end,
            control,
            path: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
            labelPoint: {
                x: 0.25 * start.x + 0.5 * control.x + 0.25 * end.x,
                y: 0.25 * start.y + 0.5 * control.y + 0.25 * end.y,
            },
        };
    }

    function decorateNodesWithConnectionCounts(nodes, edges) {
        const counts = new Map(nodes.map((node) => [node.id, 0]));
        edges.forEach((edge) => {
            counts.set(edge.source, (counts.get(edge.source) || 0) + 1);
            counts.set(edge.target, (counts.get(edge.target) || 0) + 1);
        });

        const values = [...counts.values()];
        const minConnections = values.length ? Math.min(...values) : 0;
        const maxConnections = values.length ? Math.max(...values) : 0;
        const spread = Math.max(1, maxConnections - minConnections);

        return nodes.map((node) => {
            const connectionCount = counts.get(node.id) || 0;
            const normalizedConnectionCount = (connectionCount - minConnections) / spread;
            return {
                ...node,
                connectionCount,
                normalizedConnectionCount,
            };
        });
    }

    function graphLayoutSignature(graph) {
        return graph.nodes
            .map((node) => `${node.id}:${node.connectionCount || 0}`)
            .sort()
            .join("|");
    }

    function buildGraph() {
        const personIds = new Set(state.data.people.map((person) => person.id));
        const nodes = [
            ...state.data.people.map((person) => ({
                id: `person:${person.id}`,
                entity: "person",
                entityId: person.id,
                faceIdentityId: caches.personImmichFaceLink.get(person.id)?.identity?.id || null,
                deceased: Boolean(person.date_of_death),
                label: `${person.first_name} ${person.last_name || ""}`.trim() || `Person #${person.id}`,
                labelLines: [person.first_name || "", person.last_name || ""].filter(Boolean),
            })),
            ...state.data.brands.map((brand) => ({
                id: `brand:${brand.id}`,
                entity: "brand",
                entityId: brand.id,
                label: brand.name || `Brand #${brand.id}`,
                labelLines: [brand.name || `Brand #${brand.id}`],
            })),
            ...state.data.circles.map((circle) => ({
                id: `circle:${circle.id}`,
                entity: "circle",
                entityId: circle.id,
                label: circle.name || `Circle #${circle.id}`,
                labelLines: [circle.name || `Circle #${circle.id}`],
            })),
            ...state.data.events.map((event) => ({
                id: `event:${event.id}`,
                entity: "event",
                entityId: event.id,
                label: event.title || `Event #${event.id}`,
                labelLines: [event.title || `Event #${event.id}`],
            })),
            ...state.data.locations.map((location) => {
                const label = location.label || location.location || `Location #${location.id}`;
                return {
                    id: `location:${location.id}`,
                    entity: "location",
                    entityId: location.id,
                    label,
                    labelLines: [label],
                };
            }),
        ];

        const edges = [];
        const edgeIds = new Set();
        const associationPairs = new Set();
        const addEdge = (edge) => {
            if (edgeIds.has(edge.id)) {
                return;
            }
            if (edge.type === "association") {
                const pair = keyPair(edge.source, edge.target);
                if (associationPairs.has(pair)) {
                    return;
                }
                associationPairs.add(pair);
            }
            edgeIds.add(edge.id);
            edges.push(edge);
        };

        const sharedEventCounts = new Map();
        state.data.events.forEach((event) => {
            const participants = (caches.topology.eventParticipantsByEventId.get(event.id) || [])
                .map((entry) => entry.person_id)
                .filter((personId) => personIds.has(personId));
            for (let i = 0; i < participants.length; i += 1) {
                for (let j = i + 1; j < participants.length; j += 1) {
                    const source = `person:${participants[i]}`;
                    const target = `person:${participants[j]}`;
                    const pairKey = keyPair(source, target);
                    sharedEventCounts.set(pairKey, (sharedEventCounts.get(pairKey) || 0) + 1);
                }
            }
        });

        (caches.topology.relationships || []).forEach((relationship) => {
            if (!personIds.has(relationship.person_id_1) || !personIds.has(relationship.person_id_2)) {
                return;
            }
            const source = `person:${relationship.person_id_1}`;
            const target = `person:${relationship.person_id_2}`;
            const pairKey = keyPair(source, target);
            const eventCount = sharedEventCounts.get(pairKey) || 0;

            addEdge({
                id: `relationship:${relationship.id}`,
                type: "relationship",
                source,
                target,
                label: relationship.relationship_type || "",
                emoji: relationEmoji(relationship.relationship_type),
                weight: 1 + eventCount,
                inactive: !isAssociationActive(relationship),
            });
        });

        state.data.circles.forEach((circle) => {
            const members = (caches.topology.circleMembersByCircleId.get(circle.id) || [])
                .filter((member) => personIds.has(Number(member.person_id ?? member)));
            members.forEach((member) => {
                const memberId = Number(member.person_id ?? member);
                const pairKey = `${memberId}:${circle.id}`;
                addEdge({
                    id: `membership:${pairKey}`,
                    type: "membership",
                    source: `person:${memberId}`,
                    target: `circle:${circle.id}`,
                    weight: 1,
                    label: "Social circle membership",
                    inactive: !isAssociationActive(member),
                });
            });
        });

        (caches.topology.personBrandAffiliations || new Map()).forEach((brandAssociations, personId) => {
            if (!personIds.has(personId)) {
                return;
            }
            brandAssociations.forEach((association, brandId) => {
                addEdge({
                    id: `affiliation:${personId}:${brandId}`,
                    type: "affiliation",
                    source: `person:${personId}`,
                    target: `brand:${brandId}`,
                    label: "Affiliation",
                    inactive: !isAssociationActive(association),
                });
            });
        });

        state.data.events.forEach((event) => {
            const eventNodeId = `event:${event.id}`;
            (caches.topology.eventParticipantsByEventId.get(event.id) || []).forEach((participant) => {
                if (!personIds.has(participant.person_id)) {
                    return;
                }
                addEdge({
                    id: `participation:${event.id}:${participant.person_id}`,
                    type: "participation",
                    source: eventNodeId,
                    target: `person:${participant.person_id}`,
                    label: "Event participant",
                });
            });
            (event.circle_ids || []).forEach((circleId) => {
                addEdge({
                    id: `association:event:${event.id}:circle:${circleId}`,
                    type: "association",
                    source: eventNodeId,
                    target: `circle:${circleId}`,
                    label: "Social circle event",
                });
            });
            (event.location_ids || []).forEach((locationId) => {
                addEdge({
                    id: `association:event:${event.id}:location:${locationId}`,
                    type: "association",
                    source: eventNodeId,
                    target: `location:${locationId}`,
                    label: "Event location",
                });
            });
        });

        (caches.locationAssociations || new Map()).forEach((associations, locationId) => {
            (associations || []).forEach((association) => {
                const entity = association.entity_type === "social_circle"
                    ? "circle"
                    : association.entity_type;
                if (!ENTITY_COLLECTIONS[entity]) {
                    return;
                }
                addEdge({
                    id: `association:location:${locationId}:${entity}:${association.entity_id}`,
                    type: "association",
                    source: `location:${locationId}`,
                    target: `${entity}:${association.entity_id}`,
                    label: `${ENTITY_LABELS[entity]} location`,
                    inactive: !isAssociationActive(association),
                });
            });
        });

        return {
            nodes: decorateNodesWithConnectionCounts(nodes, edges),
            edges,
        };
    }

    function applyFilters(graph) {
        const selectedNodeIds = new Set(
            (state.topologyFilters.entities || []).map(({ entity, entityId }) => `${entity}:${entityId}`)
        );
        const filteredEdges = graph.edges.filter((edge) => {
            return selectedNodeIds.has(edge.source) && selectedNodeIds.has(edge.target);
        });
        const filteredNodes = graph.nodes.filter((node) => selectedNodeIds.has(node.id));

        return {
            nodes: decorateNodesWithConnectionCounts(filteredNodes, filteredEdges),
            edges: filteredEdges,
        };
    }

    function ensurePosition(node, width, height) {
        if (!positions.has(node.id)) {
            const seed = hashString(node.id);
            const angle = ((seed % 360) / 360) * Math.PI * 2;
            const outwardBias = 1 - (node.normalizedConnectionCount || 0);
            const innerRadius = node.entity === "circle"
                ? Math.min(width, height) * 0.14
                : Math.min(width, height) * 0.1;
            const outerRadius = node.entity === "circle"
                ? Math.min(width, height) * 0.34
                : Math.min(width, height) * 0.42;
            const radius = innerRadius + ((outerRadius - innerRadius) * outwardBias);
            const jitterRadius = Math.max(8, radius * 0.08);
            const jitterAngle = ((((Math.floor(seed / 360)) % 360) / 360) * Math.PI * 2);
            positions.set(node.id, {
                x: (width * 0.5) + (Math.cos(angle) * radius) + (Math.cos(jitterAngle) * jitterRadius),
                y: (height * 0.5) + (Math.sin(angle) * radius) + (Math.sin(jitterAngle) * jitterRadius),
            });
            velocities.set(node.id, { x: 0, y: 0 });
        }
    }

    function stepSimulation(nodes, edges, width, height) {
        const repulsion = 3200;
        const spring = 0.015;
        const damping = 0.86;
        const centerPull = 0.004;
        const boundaryPadding = getSimulationPadding(nodes.length);

        nodes.forEach((node) => ensurePosition(node, width, height));

        for (let i = 0; i < nodes.length; i += 1) {
            const nodeA = nodes[i];
            const posA = positions.get(nodeA.id);
            const velA = velocities.get(nodeA.id);

            for (let j = i + 1; j < nodes.length; j += 1) {
                const nodeB = nodes[j];
                const posB = positions.get(nodeB.id);
                const velB = velocities.get(nodeB.id);
                const radiusA = getNodeHitMetrics(nodeA).collisionRadius;
                const radiusB = getNodeHitMetrics(nodeB).collisionRadius;

                const dx = posB.x - posA.x;
                const dy = posB.y - posA.y;
                const distSq = Math.max(dx * dx + dy * dy, 120);
                const dist = Math.sqrt(distSq);
                const repulsionScale = nodeA.entity === "circle" || nodeB.entity === "circle" ? 1.9 : 1;
                const force = (repulsion * repulsionScale) / distSq;
                const fx = (dx / dist) * force;
                const fy = (dy / dist) * force;

                velA.x -= fx;
                velA.y -= fy;
                velB.x += fx;
                velB.y += fy;

                const minimumGap = radiusA + radiusB + (nodeA.entity === "circle" || nodeB.entity === "circle" ? 44 : 12);
                if (dist < minimumGap) {
                    const overlap = (minimumGap - dist) * 0.06;
                    const pushX = (dx / dist) * overlap;
                    const pushY = (dy / dist) * overlap;
                    velA.x -= pushX;
                    velA.y -= pushY;
                    velB.x += pushX;
                    velB.y += pushY;
                }
            }
        }

        edges.forEach((edge) => {
            const posA = positions.get(edge.source);
            const posB = positions.get(edge.target);
            const velA = velocities.get(edge.source);
            const velB = velocities.get(edge.target);

            if (!posA || !posB || !velA || !velB) {
                return;
            }

            const dx = posB.x - posA.x;
            const dy = posB.y - posA.y;
            const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 1);
            let targetDist = 120;
            if (edge.type === "affiliation") {
                targetDist = 165;
            } else if (edge.type === "membership") {
                targetDist = 175;
            }
            const force = (dist - targetDist) * spring;
            const fx = (dx / dist) * force;
            const fy = (dy / dist) * force;

            velA.x += fx;
            velA.y += fy;
            velB.x -= fx;
            velB.y -= fy;

            if (edge.type === "membership") {
                const sourceNode = nodes.find((node) => node.id === edge.source);
                const targetNode = nodes.find((node) => node.id === edge.target);
                const circleNode = sourceNode?.entity === "circle" ? sourceNode : targetNode?.entity === "circle" ? targetNode : null;
                const personNode = sourceNode?.entity === "person" ? sourceNode : targetNode?.entity === "person" ? targetNode : null;
                if (circleNode && personNode) {
                    const circlePos = positions.get(circleNode.id);
                    const personPos = positions.get(personNode.id);
                    const personVel = velocities.get(personNode.id);
                    if (circlePos && personPos && personVel) {
                        const membershipSeed = hashString(`${circleNode.id}:${personNode.id}`);
                        const orbitAngle = (membershipSeed % 360) * (Math.PI / 180);
                        const orbitRadius = 110;
                        const anchorX = circlePos.x + (Math.cos(orbitAngle) * orbitRadius);
                        const anchorY = circlePos.y + (Math.sin(orbitAngle) * orbitRadius);
                        personVel.x += (anchorX - personPos.x) * 0.0025;
                        personVel.y += (anchorY - personPos.y) * 0.0025;
                    }
                }
            }
        });

        let kineticEnergy = 0;
        nodes.forEach((node) => {
            const pos = positions.get(node.id);
            const vel = velocities.get(node.id);
            if (node.id === draggedNodeId) {
                vel.x = 0;
                vel.y = 0;
                return;
            }
            const connectionBias = node.normalizedConnectionCount || 0;
            const nodeCenterPull = centerPull * (0.35 + (connectionBias * 1.25));

            vel.x += (width * 0.5 - pos.x) * nodeCenterPull;
            vel.y += (height * 0.5 - pos.y) * nodeCenterPull;

            vel.x *= damping;
            vel.y *= damping;

            pos.x = Math.min(width - boundaryPadding, Math.max(boundaryPadding, pos.x + vel.x));
            pos.y = Math.min(height - boundaryPadding, Math.max(boundaryPadding, pos.y + vel.y));
            
            kineticEnergy += vel.x * vel.x + vel.y * vel.y;
        });

        return kineticEnergy;
    }

    async function openTopologyEntity(entity, rawEntityId) {
        const entityId = Number(rawEntityId);
        if (!Number.isInteger(entityId) || entityId <= 0) {
            return;
        }

        if (document.fullscreenElement?.classList.contains("topology-panel")) {
            try {
                await document.exitFullscreen();
            } catch (error) {
                console.error("Unable to exit topology fullscreen.", error);
                return;
            }
        }

        if (entity === "person") {
            await actions.openPersonFromContext(entityId);
        } else if (entity === "brand") {
            await actions.openBrandFromContext(entityId);
        } else if (entity === "circle") {
            state.activeSection = "circles";
            await actions.selectCircle(entityId);
        } else if (entity === "event") {
            await actions.openEventFromContext(entityId);
        } else if (entity === "location") {
            state.activeSection = "locations";
            await actions.selectLocation(entityId);
        } else if (entity === "event") {
            await actions.openEventFromContext(entityId);
        } else if (entity === "location") {
            state.activeSection = "locations";
            await actions.selectLocation(entityId);
        }
    }

    function drawGraph(graph) {
        const svg = document.getElementById("topology-graph");
        if (!svg) {
            return;
        }

        const { width, height } = getGraphDimensions(graph.nodes.length);
        simulationBounds = { width, height };
        activeGraphRef = graph;
        svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        svg.setAttribute("preserveAspectRatio", "xMidYMid meet");

        if (animationFrameId !== null) {
            window.cancelAnimationFrame(animationFrameId);
            animationFrameId = null;
        }

        const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
        const nextLayoutSignature = graphLayoutSignature(graph);
        if (lastLayoutSignature !== nextLayoutSignature) {
            positions.clear();
            velocities.clear();
            lastLayoutSignature = nextLayoutSignature;
        }

        const renderFrame = () => {
            while (svg.firstChild) {
                svg.removeChild(svg.firstChild);
            }

            const viewportGroup = document.createElementNS(SVG_NS, "g");
            viewportGroup.setAttribute("transform", `translate(${viewport.tx}, ${viewport.ty}) scale(${viewport.scale})`);
            svg.appendChild(viewportGroup);
            viewportGroupRef = viewportGroup;

            const defs = document.createElementNS(SVG_NS, "defs");
            viewportGroup.appendChild(defs);

            graph.edges.forEach((edge) => {
                const source = positions.get(edge.source);
                const target = positions.get(edge.target);
                if (!source || !target || !nodesById.has(edge.source) || !nodesById.has(edge.target)) {
                    return;
                }

                const isConnectedToHoveredNode = hoveredNodeId && (edge.source === hoveredNodeId || edge.target === hoveredNodeId);
                const hasHoverFocus = Boolean(hoveredNodeId);

                const geometry = computeEdgeGeometry(edge, positions, nodesById, graph.nodes);
                if (!geometry) {
                    return;
                }

                const path = document.createElementNS(SVG_NS, "path");
                path.setAttribute("d", geometry.path);
                path.setAttribute("fill", "none");
                path.setAttribute("stroke", edge.inactive ? "#888" :EDGE_COLORS[edge.type] || "#888");
                path.setAttribute("stroke-width", String(edge.weight ? Math.min(7, 1 + edge.weight * 0.45) : 2));
                const opacity = (hasHoverFocus ? (isConnectedToHoveredNode ? "1" : "0.18") : "0.78");
                path.setAttribute("stroke-dasharray", edge.inactive ? "5,5" : "");
                path.setAttribute("opacity", opacity);
                if (isConnectedToHoveredNode) {
                    path.setAttribute("stroke-width", String((edge.weight ? Math.min(7, 1 + edge.weight * 0.45) : 2) + 1.25));
                }
                viewportGroup.appendChild(path);

                if (edge.emoji) {
                    const emoji = document.createElementNS(SVG_NS, "text");
                    emoji.textContent = edge.emoji;
                    emoji.setAttribute("x", String(geometry.labelPoint.x));
                    emoji.setAttribute("y", String(geometry.labelPoint.y - 4));
                    emoji.setAttribute("text-anchor", "middle");
                    emoji.setAttribute("font-size", "16");
                    viewportGroup.appendChild(emoji);
                }
            });

            graph.nodes.forEach((node) => {
                const pos = positions.get(node.id);
                if (!pos) {
                    return;
                }

                const metrics = getNodeHitMetrics(node);
                const isHovered = hoveredNodeId === node.id;
                const isAdjacentToHovered = hoveredNodeId && graph.edges.some((edge) => {
                    return (edge.source === hoveredNodeId && edge.target === node.id)
                        || (edge.target === hoveredNodeId && edge.source === node.id);
                });
                const shouldFade = hoveredNodeId && !isHovered && !isAdjacentToHovered;

                const group = document.createElementNS(SVG_NS, "g");
                group.setAttribute("class", "topology-node");
                group.setAttribute("transform", `translate(${pos.x}, ${pos.y})`);
                const opacity = (shouldFade ? 0.32 : 1) * (node.deceased ? 0.5 : 1);
                group.setAttribute("opacity", String(opacity));
                group.dataset.nodeId = node.id;
                group.dataset.entity = node.entity;
                group.dataset.entityId = String(node.entityId);

                const hitbox = document.createElementNS(SVG_NS, "rect");
                hitbox.setAttribute("x", String(metrics.left));
                hitbox.setAttribute("y", String(metrics.top));
                hitbox.setAttribute("width", String(metrics.right - metrics.left));
                hitbox.setAttribute("height", String(metrics.bottom - metrics.top));
                hitbox.setAttribute("rx", "12");
                hitbox.setAttribute("fill", "transparent");
                group.appendChild(hitbox);

                const circle = document.createElementNS(SVG_NS, "circle");
                const palette = getEntityAvatarPalette(node.entity);
                const radius = getNodeRadius(node);
                
                circle.setAttribute("r", String(radius));
                circle.setAttribute("fill", palette.fill);
                circle.setAttribute("stroke", palette.stroke);
                circle.setAttribute("stroke-width", isHovered || isAdjacentToHovered ? "3.5" : "2");
                group.appendChild(circle);

                const avatarUrl = node.entity === "person" && node.faceIdentityId
                    ? caches.immichFaceAvatarBlobUrls.get(Number(node.faceIdentityId))
                    : null;

                if (avatarUrl) {
                    const clipPath = document.createElementNS(SVG_NS, "clipPath");
                    clipPath.setAttribute("id", getNodeClipPathId(node));
                    const clipCircle = document.createElementNS(SVG_NS, "circle");
                    clipCircle.setAttribute("r", String(Math.max(0, radius - 2)));
                    clipPath.appendChild(clipCircle);
                    defs.appendChild(clipPath);

                    const image = document.createElementNS(SVG_NS, "image");
                    const imageRadius = Math.max(0, radius - 2);
                    image.setAttribute("x", String(-imageRadius));
                    image.setAttribute("y", String(-imageRadius));
                    image.setAttribute("width", String(imageRadius * 2));
                    image.setAttribute("height", String(imageRadius * 2));
                    image.setAttribute("preserveAspectRatio", "xMidYMid slice");
                    image.setAttribute("clip-path", `url(#${getNodeClipPathId(node)})`);
                    image.setAttribute("href", avatarUrl);
                    if (node.deceased) {
                        image.classList.add("topology-node-avatar--deceased");
                    }
                    group.appendChild(image);
                } else {
                    if (node.entity === "person" && node.faceIdentityId) {
                        scheduleFaceImageLoad(node.faceIdentityId);
                    }

                    const initials = document.createElementNS(SVG_NS, "text");
                    initials.textContent = getAvatarInitials(node.label);
                    initials.setAttribute("text-anchor", "middle");
                    initials.setAttribute("dy", "5");
                    initials.setAttribute("font-size", "10");
                    initials.setAttribute("font-weight", "700");
                    group.appendChild(initials);
                }

                const label = document.createElementNS(SVG_NS, "text");
                label.setAttribute("text-anchor", "middle");
                label.setAttribute("y", String(metrics.labelTopOffset));
                label.setAttribute("font-size", "12");
                label.setAttribute("class", "topology-node-label");
                metrics.labelLines.forEach((line, index) => {
                    const tspan = document.createElementNS(SVG_NS, "tspan");
                    tspan.textContent = line;
                    tspan.setAttribute("x", "0");
                    if (index === 0) {
                        tspan.setAttribute("dy", "0");
                    } else {
                        tspan.setAttribute("dy", String(metrics.lineHeight));
                    }
                    label.appendChild(tspan);
                });
                group.appendChild(label);

                viewportGroup.appendChild(group);
            });
        };

        renderFrameRef = renderFrame;

        if (!graphHandlersBound) {
            graphHandlersBound = true;
            let isPanning = false;
            let lastPanPoint = null;
            let pendingNodePointer = null;
            let activePointerId = null;

            svg.addEventListener("wheel", (event) => {
                event.preventDefault();
                const pointer = getSvgPoint(event, svg);
                const scaleFactor = event.deltaY < 0 ? 1.08 : 0.92;
                const nextScale = Math.min(3.5, Math.max(0.35, viewport.scale * scaleFactor));

                const localX = (pointer.x - viewport.tx) / viewport.scale;
                const localY = (pointer.y - viewport.ty) / viewport.scale;

                viewport.scale = nextScale;
                viewport.tx = pointer.x - localX * viewport.scale;
                viewport.ty = pointer.y - localY * viewport.scale;

                if (renderFrameRef) {
                    renderFrameRef();
                }
            }, { passive: false });

            svg.addEventListener("pointerdown", (event) => {
                if (event.button !== 0 || !event.isPrimary) {
                    return;
                }

                activePointerId = event.pointerId;
                const targetNode = findNodeGroup(event.target);
                if (targetNode) {
                    const nodeId = targetNode.dataset.nodeId;
                    if (!nodeId || !positions.has(nodeId)) {
                        return;
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    isPanning = false;
                    pendingNodePointer = {
                        pointerId: event.pointerId,
                        nodeId,
                        entity: targetNode.dataset.entity,
                        entityId: targetNode.dataset.entityId,
                        startX: event.clientX,
                        startY: event.clientY,
                    };
                    svg.setPointerCapture?.(event.pointerId);
                    return;
                }

                event.preventDefault();
                isPanning = true;
                lastPanPoint = getSvgPoint(event, svg);
                svg.style.cursor = "grabbing";
            });

            svg.addEventListener("mousemove", (event) => {
                if (draggedNodeId || isPanning) {
                    if (hoveredNodeId !== null) {
                        hoveredNodeId = null;
                        if (renderFrameRef) {
                            renderFrameRef();
                        }
                    }
                    return;
                }

                const targetNode = findNodeGroup(event.target);
                const nextHoveredNodeId = targetNode?.dataset.nodeId || null;
                if (hoveredNodeId === nextHoveredNodeId) {
                    return;
                }

                hoveredNodeId = nextHoveredNodeId;
                if (renderFrameRef) {
                    renderFrameRef();
                }
            });

            svg.addEventListener("mouseleave", () => {
                if (hoveredNodeId === null) {
                    return;
                }

                hoveredNodeId = null;
                if (renderFrameRef) {
                    renderFrameRef();
                }
            });

            window.addEventListener("pointermove", (event) => {
                if (event.pointerId !== activePointerId) {
                    return;
                }

                if (pendingNodePointer && !draggedNodeId) {
                    const deltaX = event.clientX - pendingNodePointer.startX;
                    const deltaY = event.clientY - pendingNodePointer.startY;
                    if ((deltaX * deltaX) + (deltaY * deltaY) < 64) {
                        return;
                    }
                    draggedNodeId = pendingNodePointer.nodeId;
                    svg.style.cursor = "grabbing";
                    scheduleSimulation();
                }

                if (draggedNodeId) {
                    const draggedPos = positions.get(draggedNodeId);
                    const draggedVelocity = velocities.get(draggedNodeId);
                    if (draggedPos) {
                        const worldPoint = getPointerWorldPosition(event, svg);
                        const boundaryPadding = getSimulationPadding(activeGraphRef?.nodes.length || 1);
                        draggedPos.x = Math.min(
                            simulationBounds.width - boundaryPadding,
                            Math.max(boundaryPadding, worldPoint.x)
                        );
                        draggedPos.y = Math.min(
                            simulationBounds.height - boundaryPadding,
                            Math.max(boundaryPadding, worldPoint.y)
                        );
                        if (draggedVelocity) {
                            draggedVelocity.x = 0;
                            draggedVelocity.y = 0;
                        }
                        if (renderFrameRef) {
                            renderFrameRef();
                        }
                    }
                    return;
                }
                if (!isPanning) {
                    return;
                }
                const currentPanPoint = getSvgPoint(event, svg);
                const panDelta = getPanDelta(currentPanPoint, lastPanPoint);
                viewport.tx += panDelta.x;
                viewport.ty += panDelta.y;
                lastPanPoint = currentPanPoint;
                if (renderFrameRef) {
                    renderFrameRef();
                }
            });

            const finishPointer = (event, shouldOpenEntity) => {
                if (event.pointerId !== activePointerId) {
                    return;
                }

                if (pendingNodePointer?.pointerId === event.pointerId) {
                    const pending = pendingNodePointer;
                    pendingNodePointer = null;
                    if (draggedNodeId) {
                        const releasedVelocity = velocities.get(draggedNodeId);
                        if (releasedVelocity) {
                            releasedVelocity.x = 0;
                            releasedVelocity.y = 0;
                        }
                        draggedNodeId = null;
                        svg.style.cursor = "default";
                        scheduleSimulation();
                    } else if (shouldOpenEntity) {
                        void openTopologyEntity(pending.entity, pending.entityId);
                    }
                }

                if (isPanning) {
                    isPanning = false;
                    lastPanPoint = null;
                }
                activePointerId = null;
                svg.style.cursor = "default";
            };

            window.addEventListener("pointerup", (event) => finishPointer(event, true));
            window.addEventListener("pointercancel", (event) => finishPointer(event, false));
        }

        graph.nodes.forEach((node) => ensurePosition(node, width, height));
        renderFrame();
        scheduleSimulation(graph);
    }

    function bindFilterHandlers() {
        if (handlersBound) {
            return;
        }
        handlersBound = true;
        const fullscreenButton = document.getElementById("topology-fullscreen-toggle");
        const panel = fullscreenButton?.closest(".topology-panel");
        if (fullscreenButton && panel) {
            const isSupported = Boolean(panel.requestFullscreen && document.exitFullscreen);
            fullscreenButton.disabled = !isSupported;
            if (!isSupported) {
                fullscreenButton.title = "Fullscreen is not supported by this browser.";
            }
            fullscreenButton.addEventListener("click", async () => {
                try {
                    if (document.fullscreenElement === panel) {
                        await document.exitFullscreen();
                    } else {
                        await panel.requestFullscreen();
                    }
                } catch (error) {
                    fullscreenButton.title = error.message || "Unable to change fullscreen mode.";
                    console.error("Unable to change topology fullscreen mode.", error);
                }
            });
            document.addEventListener("fullscreenchange", () => {
                const isFullscreen = document.fullscreenElement === panel;
                fullscreenButton.textContent = isFullscreen ? "Exit fullscreen" : "Fullscreen";
                fullscreenButton.setAttribute("aria-pressed", String(isFullscreen));
            });
        }
        document.querySelectorAll("[data-topology-add]").forEach((button) => {
            button.addEventListener("click", () => openEntityPicker(button.dataset.topologyAdd));
        });
    }

    function renderLegend() {
        const legend = document.getElementById("topology-legend");
        if (!legend) {
            return;
        }
        legend.innerHTML = "";
        [
            { color: EDGE_COLORS.relationship, label: "Relationships" },
            { color: EDGE_COLORS.membership, label: "Social circles" },
            { color: EDGE_COLORS.affiliation, label: "Brands" },
            { color: EDGE_COLORS.participation, label: "Events" },
            { color: EDGE_COLORS.association, label: "Other associations" },
        ].forEach(({ color, label }) => {
            const item = createNode("span", { className: "topology-legend__item" });
            const swatch = createNode("span", { className: "topology-legend__swatch" });
            swatch.style.backgroundColor = color;
            swatch.setAttribute("aria-hidden", "true");
            item.appendChild(swatch);
            item.appendChild(createNode("span", { text: label }));
            legend.appendChild(item);
        });
    }

    function findEntity(entity, entityId) {
        const collection = ENTITY_COLLECTIONS[entity];
        return collection
            ? (state.data[collection] || []).find((item) => Number(item.id) === Number(entityId))
            : null;
    }

    function getEntityName(entity, item) {
        if (entity === "person") {
            return `${item.first_name || ""} ${item.last_name || ""}`.trim() || `Person #${item.id}`;
        }
        if (entity === "event") {
            return item.title || `Event #${item.id}`;
        }
        if (entity === "location") {
            return item.label || item.location || `Location #${item.id}`;
        }
        return item.name || `${ENTITY_LABELS[entity]} #${item.id}`;
    }

    function getEntityMemberIds(entity, item) {
        if (entity === "circle") {
            return (caches.topology.circleMembersByCircleId.get(item.id) || item.members || item.member_ids || [])
                .map((member) => Number(member.person_id ?? member))
                .filter((personId) => Number.isInteger(personId) && personId > 0);
        }
        if (entity === "brand") {
            return (caches.topology.brandMembersByBrandId.get(item.id) || item.members || [])
                .map((member) => Number(member.person_id || member))
                .filter((personId) => Number.isInteger(personId));
        }
        if (entity === "event") {
            return (caches.topology.eventParticipantsByEventId.get(item.id) || item.participants || [])
                .map((participant) => Number(participant.person_id || participant))
                .filter((personId) => Number.isInteger(personId));
        }
        if (entity === "location") {
            const associations = caches.locationAssociations.get(item.id) || item.associations || [];
            return associations
                .filter((association) => association.entity_type === "person")
                .map((association) => Number(association.entity_id))
                .filter((personId) => Number.isInteger(personId) && personId > 0);
        }
        return [];
    }

    function addTopologyEntities(entities) {
        const selected = state.topologyFilters.entities || [];
        const existing = new Set(selected.map(({ entity, entityId }) => `${entity}:${entityId}`));
        entities.forEach(({ entity, entityId }) => {
            const key = `${entity}:${entityId}`;
            if (!existing.has(key) && findEntity(entity, entityId)) {
                selected.push({ entity, entityId: Number(entityId) });
                existing.add(key);
            }
        });
        state.topologyFilters.entities = selected;
        renderTopology();
    }

    function openEntityPicker(entity) {
        const picker = document.getElementById("topology-filter-picker");
        if (!picker || !ENTITY_COLLECTIONS[entity]) {
            return;
        }
        picker.innerHTML = "";
        const selected = new Set(
            (state.topologyFilters.entities || []).map((entry) => `${entry.entity}:${entry.entityId}`)
        );
        const graph = buildGraph();
        const visibleNodeIds = new Set(applyFilters(graph).nodes.map((node) => node.id));
        const associatedVisibleNodeIds = new Map();
        graph.edges.forEach(({ source, target }) => {
            if (visibleNodeIds.has(source) && !visibleNodeIds.has(target)) {
                if (!associatedVisibleNodeIds.has(target)) {
                    associatedVisibleNodeIds.set(target, new Set());
                }
                associatedVisibleNodeIds.get(target).add(source);
            } else if (visibleNodeIds.has(target) && !visibleNodeIds.has(source)) {
                if (!associatedVisibleNodeIds.has(source)) {
                    associatedVisibleNodeIds.set(source, new Set());
                }
                associatedVisibleNodeIds.get(source).add(target);
            }
        });
        const options = (state.data[ENTITY_COLLECTIONS[entity]] || [])
            .filter((item) => !selected.has(`${entity}:${item.id}`))
            .map((item) => ({
                value: String(item.id),
                label: getEntityName(entity, item),
                relevance: associatedVisibleNodeIds.get(`${entity}:${item.id}`)?.size || 0,
            }))
            .sort((left, right) => right.relevance - left.relevance);
        if (!options.length) {
            picker.appendChild(createNode("p", {
                className: "muted",
                text: `No more ${ENTITY_LABELS[entity].toLowerCase()}s to add.`,
            }));
            return;
        }
        const combobox = createCombobox(options, "", {
            placeholder: `Search ${ENTITY_LABELS[entity].toLowerCase()}s to add`,
            sortOptions: (left, right) => right.relevance - left.relevance,
        });
        combobox.addEventListener("change", () => {
            if (!combobox.value) {
                return;
            }
            picker.innerHTML = "";
            addTopologyEntities([{ entity, entityId: Number(combobox.value) }]);
        });
        picker.appendChild(combobox);
        combobox.querySelector("input[type='text']")?.focus();
    }

    function renderFilterItems() {
        const container = document.getElementById("topology-filter-items");
        if (!container) {
            return;
        }
        const selectedEntities = [...(state.topologyFilters.entities || [])].sort((left, right) => {
            return ENTITY_ORDER.indexOf(left.entity) - ENTITY_ORDER.indexOf(right.entity);
        });
        const signature = JSON.stringify(selectedEntities.map(({ entity, entityId }) => {
            const item = findEntity(entity, entityId);
            return [entity, Number(entityId), item ? getEntityName(entity, item) : null];
        }));
        const validEntityCount = selectedEntities.filter(({ entity, entityId }) => {
            return Boolean(findEntity(entity, entityId));
        }).length;
        if (signature === renderedFilterItemsSignature && container.childElementCount === validEntityCount) {
            selectedEntities.forEach(({ entity, entityId }) => {
                if (entity !== "person") {
                    return;
                }
                const item = findEntity(entity, entityId);
                const chip = [...container.children].find((entry) => {
                    return entry.dataset.entity === entity && Number(entry.dataset.entityId) === Number(entityId);
                });
                if (!item || !chip) {
                    return;
                }
                const faceIdentityId = caches.personImmichFaceLink.get(item.id)?.identity?.id || null;
                if (chip.dataset.faceIdentityId === String(faceIdentityId || "")) {
                    return;
                }
                chip.dataset.faceIdentityId = String(faceIdentityId || "");
                const avatar = createPersonAvatar(
                    getEntityName(entity, item),
                    faceIdentityId,
                    actions.resolveImmichFaceImageUrl,
                    "list-avatar topology-filter-chip__avatar",
                );
                const currentAvatar = chip.querySelector(".topology-filter-chip__avatar");
                if (currentAvatar) {
                    currentAvatar.replaceWith(avatar);
                } else {
                    chip.appendChild(avatar);
                }
            });
            return;
        }

        container.innerHTML = "";
        renderedFilterItemsSignature = signature;
        selectedEntities.forEach(({ entity, entityId }) => {
            const item = findEntity(entity, entityId);
            if (!item) {
                return;
            }
            const name = getEntityName(entity, item);
            const chip = createNode("div", {
                className: `topology-filter-chip topology-filter-chip--${entity}`,
                attrs: {
                    "aria-label": `${ENTITY_LABELS[entity]}: ${name}`,
                    title: `${ENTITY_LABELS[entity]}: ${name}`,
                },
                dataset: { entity, entityId },
            });
            if (entity === "person") {
                const faceIdentityId = caches.personImmichFaceLink.get(item.id)?.identity?.id || null;
                chip.dataset.faceIdentityId = String(faceIdentityId || "");
                chip.appendChild(createPersonAvatar(
                    name,
                    faceIdentityId,
                    actions.resolveImmichFaceImageUrl,
                    "list-avatar topology-filter-chip__avatar",
                ));
            } else {
                chip.appendChild(createNode("span", { text: name }));
            }
            if (entity !== "person") {
                const addMembers = createNode("button", {
                    className: "ghost-button topology-filter-chip__members",
                    text: "Add members",
                    type: "button",
                });
                addMembers.addEventListener("click", () => {
                    const currentItem = findEntity(entity, entityId);
                    if (!currentItem) {
                        return;
                    }
                    addTopologyEntities(getEntityMemberIds(entity, currentItem).map((personId) => ({
                        entity: "person",
                        entityId: personId,
                    })));
                });
                chip.appendChild(addMembers);
            }
            const remove = createNode("button", {
                className: "topology-filter-chip__remove",
                text: "×",
                type: "button",
                attrs: { "aria-label": `Remove ${name} from topology` },
            });
            remove.addEventListener("click", () => {
                state.topologyFilters.entities = state.topologyFilters.entities.filter((entry) => {
                    return entry.entity !== entity || Number(entry.entityId) !== Number(entityId);
                });
                renderTopology();
            });
            chip.appendChild(remove);
            container.appendChild(chip);
        });
    }

    function renderTopology() {
        const section = document.getElementById("section-topology");
        if (!section) {
            return;
        }

        if (state.activeSection !== "topology") {
            if (animationFrameId !== null) {
                window.cancelAnimationFrame(animationFrameId);
                animationFrameId = null;
            }
            return;
        }

        bindFilterHandlers();
        renderFilterItems();
        renderLegend();

        const graph = applyFilters(buildGraph());
        drawGraph(graph);
    }

    return {
        renderTopology,
    };
}
