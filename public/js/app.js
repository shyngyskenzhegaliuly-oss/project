function savedTheme() {
    try {
        return localStorage.getItem("theme");
    } catch {
        return null;
    }
}

document.documentElement.dataset.theme =
    savedTheme() || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

const images = {
    "e-1": "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTNBTmGKzqdBpRdegagOjElnmDT4U5vDtzz_72FgUgZ9WczE8F7JhcJGt9f&s=10",
    "e-2": "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcS4VnqZ42QMRvOs5oDUgRDChtNEofyFFj0UvwCIU97w5hA7dO3Ce74jbeYH&s=10",
    "e-3": "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQn17ORaMakHji7tjlTqO4wBmajvrM9a4q0xo0kGNTZJwWr-by8ET5Rd24&s=10",
    "e-4": "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQTOf5Z2hdsE8XPjl1OSrKMtAlRtAJl8rsAqAb4hhLycZUfxpQA4Z9rNIoP&s=10",
    "e-5": "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTzo2Uwnr9R1ITtMe1rPk2v_h6MGo1PtNTbkgoKkzOrdP6PRp5dX87S1zsB&s=10",
    "e-6": "https://naqtygazeti.kz/wp-content/uploads/2026/09/WhatsApp-Image-2026-09-30-at-08.13.44-e1790740731630.jpeg"
};

const token = "Bearer demo-visitor";
const statusNames = {
    pending: "Күтілуде",
    confirmed: "Расталды",
    rejected: "Қабылданбады",
    cancelled: "Болдырылмады"
};

const eventsList = document.getElementById("events-list");
const bookingsList = document.getElementById("bookings-list");
const statusText = document.getElementById("status");
const search = document.getElementById("search");

let controller;
let lastSeq = 0;

async function api(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: { "Authorization": token, ...options.headers }
    });
    const data = await response.json();

    if (!response.ok) {
        const error = new Error(data.message);
        error.status = response.status;
        throw error;
    }

    return data;
}

function isEvent(e) {
    return e && typeof e.id === "string" && typeof e.title === "string" &&
        Number.isInteger(e.version) && Number.isInteger(e.remaining) &&
        !Number.isNaN(Date.parse(e.startsAt));
}

function isBooking(b) {
    return b && typeof b.id === "string" && typeof b.eventId === "string" &&
        Number.isInteger(b.version) && Object.hasOwn(statusNames, b.status);
}

function checkList(data, check) {
    if (!Array.isArray(data.items) || !data.items.every(check)) {
        throw new Error("Сервер жауабы жарамсыз.");
    }
    return data.items;
}

function formatTime(iso) {
    return new Intl.DateTimeFormat("ru-RU", {
        timeZone: "Asia/Qyzylorda",
        dateStyle: "short",
        timeStyle: "short"
    }).format(new Date(iso));
}

function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
}

function eventCard(event) {
    const card = element("article", "", "card");

    if (images[event.id]) {
        const image = element("img", "", "card-img");
        image.src = images[event.id];
        image.alt = event.title;
        card.append(image);
    }

    card.append(
        element("h3", event.title),
        element("p", event.description),
        element("p", "📅 " + formatTime(event.startsAt), "event-info"),
        element("p", "📍 " + event.venueName, "event-info"),
        element("p", "👥 Орындар: " + (event.capacity - event.remaining) + "/" + event.capacity, "event-info")
    );

    return card;
}

async function activeBookings(signal) {
    const lists = await Promise.all(["pending", "confirmed"].map(async (status) => {
        const data = await api("/api/me/bookings?pageSize=50&status=" + status, { signal });
        return checkList(data, isBooking);
    }));
    return lists.flat();
}

async function bookEvent(event, button) {
    button.disabled = true;
    button.dataset.key = button.dataset.key || crypto.randomUUID();

    try {
        await api("/api/bookings", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": button.dataset.key
            },
            body: JSON.stringify({ eventId: event.id, seats: 1, expectedVersion: event.version })
        });
        await renderEvents();
    } catch (error) {
        if (error.status) await renderEvents();
        else button.disabled = false;
        statusText.textContent = error.message;
    }
}

async function renderEvents() {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    const opened = openIds(eventsList);

    try {
        const [data, bookings] = await Promise.all([
            api("/api/events?pageSize=50&q=" + encodeURIComponent(search.value), { signal: current.signal }),
            activeBookings(current.signal)
        ]);
        if (current !== controller) return;

        const events = checkList(data, isEvent);
        eventsList.replaceChildren(...events.map((event) => {
            const booked = bookings.some((b) => b.eventId === event.id);
            const button = element("button", booked ? "Брондалған" : "Брондау", "event-button");

            button.disabled = booked || event.remaining === 0 || event.status !== "published";
            button.addEventListener("click", () => bookEvent(event, button));

            const item = rowItem(event.id, event, [
                event.description,
                "📅 " + formatTime(event.startsAt),
                "📍 " + event.venueName,
                seatsLine(event)
            ], button);
            item.firstChild.nextSibling.firstChild.className = "booking-text";
            if (opened.has(event.id)) item.classList.add("open");
            return item;
        }));
        markEnter(eventsList);
        statusText.textContent = events.length ? "" : "Ештеңе табылмады.";
    } catch (error) {
        if (current === controller && error.name !== "AbortError") {
            statusText.textContent = error.message;
        }
    }
}

async function removeBooking(booking, button) {
    button.disabled = true;
    let message = "";

    try {
        await api("/api/bookings/" + booking.id, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "cancelled", expectedVersion: booking.version })
        });
    } catch (error) {
        message = error.message;
    }

    await renderBookings();
    if (message) statusText.textContent = message;
}

const icons = { "e-1": "🎵", "e-2": "🖼️", "e-3": "🎨", "e-4": "🍜", "e-5": "💃", "e-6": "🎬" };

function rowItem(id, event, lines, button) {
    const item = element("div", "", "booking");
    const head = element("button", "", "booking-head");
    const info = element("div", "", "booking-info");

    item.dataset.id = id;
    head.type = "button";
    head.setAttribute("aria-expanded", "false");
    head.append(element("span", icons[event.id] || "🎫", "booking-icon"), element("span", event.title));
    head.addEventListener("click", () => {
        const open = item.classList.toggle("open");
        head.setAttribute("aria-expanded", String(open));
    });

    info.append(...lines.map((line) => element("p", line)), button);
    item.append(head, info);
    return item;
}

function seatsLine(event) {
    return "👥 Орындар: " + (event.capacity - event.remaining) + "/" + event.capacity;
}

function openIds(list) {
    return new Set([...list.querySelectorAll(".booking.open")].map((n) => n.dataset.id));
}

function bookingItem(booking, event) {
    const button = element("button", "Броньды жою", "delete-button");
    button.addEventListener("click", () => removeBooking(booking, button));

    return rowItem(booking.id, event, [
        "📅 " + formatTime(event.startsAt),
        "📍 " + event.venueName,
        seatsLine(event),
        "🎟️ Сіздің бронь: " + booking.seats,
        "Күйі: " + statusNames[booking.status]
    ], button);
}

async function renderBookings() {
    const opened = openIds(bookingsList);

    try {
        const bookings = (await activeBookings()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const items = await Promise.all(bookings.map(async (booking) => {
            const event = await api("/api/events/" + booking.eventId).catch(() => null);
            if (!isEvent(event)) return null;

            const item = bookingItem(booking, event);
            if (opened.has(booking.id)) item.classList.add("open");
            return item;
        }));

        const visible = items.filter(Boolean);
        bookingsList.replaceChildren(...visible);
        markEnter(bookingsList);
        statusText.textContent = visible.length ? "" : "Сізде әзірге бронь жоқ.";
    } catch (error) {
        statusText.textContent = error.message;
    }
}

async function loadWeather() {
    const box = document.getElementById("weather");

    try {
        const w = await api("/api/weather");
        box.textContent =
            "Температура: " + w.temperature.value + " " + w.temperature.unit +
            ", жел: " + w.wind.value + " " + w.wind.unit +
            ". Алынған уақыты: " + formatTime(w.fetchedAt) +
            (w.stale ? " (ескірген дерек)" : "");
    } catch {
        box.textContent = "Ауа райы уақытша қолжетімсіз.";
    }
}

async function readChanges() {
    let changed = false;
    let more = true;

    while (more) {
        const data = await api("/api/changes?afterSeq=" + lastSeq);
        changed = changed || data.items.length > 0;
        lastSeq = data.nextSeq;
        more = data.hasMore;
    }

    return changed;
}

function render() {
    if (eventsList) renderEvents();
    if (bookingsList) renderBookings();
}

if (eventsList || bookingsList) {
    readChanges().catch(() => {}).finally(render);

    window.addEventListener("online", async () => {
        if (await readChanges().catch(() => false)) render();
    });
}

if (eventsList) {
    search.addEventListener("input", renderEvents);
    loadWeather();
}

const homeList = document.getElementById("home-events");

if (homeList) {
    api("/api/events?pageSize=3")
        .then((data) => {
            const events = checkList(data, isEvent);
            homeList.replaceChildren(...events.map((event) => eventCard(event)));
            stagger();
        })
        .catch(() => {
            homeList.replaceChildren(element("p", "Іс-шаралар уақытша қолжетімсіз.", "empty-message"));
        });
}

const entered = new Set();

function markEnter(list) {
    if (entered.has(list.id)) return;
    entered.add(list.id);
    [...list.children].forEach((node, i) => {
        node.classList.add("enter");
        node.style.setProperty("--i", i);
    });
}

function stagger() {
    document.querySelectorAll(".cards").forEach((list) => {
        [...list.children].forEach((node, i) => node.style.setProperty("--i", i));
    });
}

function countUp() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    document.querySelectorAll(".stat strong").forEach((node) => {
        const end = Number(node.textContent);
        let value = 0;
        node.textContent = "0";
        const timer = setInterval(() => {
            value++;
            node.textContent = String(value);
            if (value >= end) clearInterval(timer);
        }, 120);
    });
}

function setupThemeButton() {
    const nav = document.querySelector("nav");
    if (!nav) return;

    const button = element("button", "", "theme-toggle");
    button.type = "button";
    button.setAttribute("aria-label", "Түнгі режимді ауыстыру");

    const show = () => {
        button.textContent = document.documentElement.dataset.theme === "dark" ? "☀️" : "🌙";
    };

    button.addEventListener("click", () => {
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        try {
            localStorage.setItem("theme", next);
        } catch {}
        show();
    });

    show();
    nav.append(button);
}

stagger();
countUp();
setupThemeButton();