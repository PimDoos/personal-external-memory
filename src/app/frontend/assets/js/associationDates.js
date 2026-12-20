import { createButtonNode, createFormDataObject, createNode } from "./dom.js";
import { formatDate } from "./ui.js";

function dateValue(value) {
    return value ? String(value).slice(0, 10) : "";
}

export function createAssociationDateFields(startDate = "", endDate = "") {
    const fields = createNode("div", { className: "association-date-fields" });
    [
        ["Start", "start_date", startDate],
        ["End", "end_date", endDate],
    ].forEach(([label, name, value]) => {
        const input = createNode("input", {
            value: dateValue(value),
            attrs: { name, type: "date" },
        });
        fields.appendChild(createNode("label", {
            children: [createNode("span", { text: label }), input],
        }));
    });
    return fields;
}

export function createAssociationEditForm(association, identityChildren, onSave, onCancel = () => {}) {
    const form = createNode("form", { className: "association-edit-form hidden" });
    const fields = createAssociationDateFields(association.start_date, association.end_date);
    const startInput = fields.querySelector("[name='start_date']");
    const endInput = fields.querySelector("[name='end_date']");
    const editButton = createButtonNode("Edit", "secondary-button", () => {
        form.classList.remove("hidden");
        form.closest(".list-item")?.classList.add("association-card--editing");
    });
    const cancelButton = createButtonNode("Cancel", "secondary-button", () => {
        startInput.value = dateValue(association.start_date);
        endInput.value = dateValue(association.end_date);
        onCancel();
        form.classList.add("hidden");
        form.closest(".list-item")?.classList.remove("association-card--editing");
    });

    form.appendChild(createNode("div", {
        className: "association-edit-form__identity",
        children: identityChildren,
    }));
    form.appendChild(fields);
    form.appendChild(createNode("div", {
        className: "association-edit-form__actions",
        children: [
            createButtonNode("Save", "primary-button", null, { type: "submit" }),
            cancelButton,
        ],
    }));
    form.addEventListener("click", (event) => event.stopPropagation());
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const values = createFormDataObject(form);
        await onSave({
            ...values,
            start_date: values.start_date || null,
            end_date: values.end_date || null,
        });
    });
    return { editButton, form };
}

export function createAssociationDateEditor(association, onSave) {
    const form = createNode("form", { className: "association-date-form hidden" });
    const fields = createAssociationDateFields(association.start_date, association.end_date);
    const startInput = fields.querySelector("[name='start_date']");
    const endInput = fields.querySelector("[name='end_date']");
    const initialStart = startInput.value;
    const initialEnd = endInput.value;
    const editButton = createButtonNode("Edit dates", "secondary-button", () => {
        form.classList.remove("hidden");
        editButton.classList.add("hidden");
    });
    const cancelButton = createButtonNode("Cancel", "secondary-button", () => {
        startInput.value = initialStart;
        endInput.value = initialEnd;
        form.classList.add("hidden");
        editButton.classList.remove("hidden");
    });
    form.appendChild(fields);
    form.appendChild(createButtonNode("Save", "primary-button", null, { type: "submit" }));
    form.appendChild(cancelButton);
    form.addEventListener("click", (event) => event.stopPropagation());
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const values = createFormDataObject(form);
        await onSave({
            start_date: values.start_date || null,
            end_date: values.end_date || null,
        });
    });
    return { editButton, form };
}

export function associationDateRangeLabel(startDate, endDate) {
    const labels = [];
    if (startDate) {
        labels.push(`Since ${formatDate(startDate)}`);
    }
    if (endDate) {
        labels.push(`Until ${formatDate(endDate)}`);
    }
    return labels.join(" · ");
}

export function isAssociationActive(association) {
    const todayDate = new Date();
    const today = [
        todayDate.getFullYear(),
        String(todayDate.getMonth() + 1).padStart(2, "0"),
        String(todayDate.getDate()).padStart(2, "0"),
    ].join("-");
    const start = dateValue(association.start_date);
    const end = dateValue(association.end_date);
    return (!start || start <= today) && (!end || end >= today);
}

export function sortAssociationsByActivity(items) {
    return items.slice().sort((left, right) => (
        Number(isAssociationActive(right)) - Number(isAssociationActive(left))
    ));
}
