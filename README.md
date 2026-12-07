# QalaFest Ops API

## Іске қосу

Node.js 22.18 немесе одан жаңа нұсқа қажет. `npm install` керек емес.

    npm start
    npm test

Сайт: http://localhost:3000 (файлдары `public/` ішінде) · API құжаты: `openapi.yaml`

HTML файлдарын тікелей ашпаңыз: сайт тек сервер арқылы жұмыс істейді.

Бекітілген ауа райы JSON-ымен (интернетсіз, қайталанатын нәтиже):

    WEATHER_FIXTURE=fixtures/weather.json npm start

Windows PowerShell:

    $env:WEATHER_FIXTURE="fixtures/weather.json"; npm start

`fixtures/weather.json` — қолмен жасалған үлгі, нақты өлшем емес.

## Демо токендер (тек оқу үшін)

`Authorization: Bearer <token>`

| Токен | Рөл |
|---|---|
| demo-visitor, demo-visitor2 | келуші |
| demo-coordinator | Негізгі сахна координаторы |
| demo-admin | әкімші |

## Деректер моделі

| Нысан | Кілт | Байланыс |
|---|---|---|
| Venue | id | |
| Event | id | venueId → Venue |
| Booking | id | eventId → Event, userId |
| RoleAssignment | id | userId, venueId → Venue (немесе null) |
| AuditEvent | seq | entityId → Event/Booking, venueId → Venue, actorId |

## Қабылданған шешімдер

- Белсенді бронь: `pending` немесе `confirmed`.
- Бронь күйі: pending → confirmed / rejected / cancelled; confirmed → cancelled. Келуші тек өз бронын болдырмайды.
- Іс-шара күйі: draft → published / cancelled; published → completed / cancelled.
- Іс-шара болдырылмаса, оның белсенді броньдары да болдырылмайды.
- Бронь жасағанда `expectedVersion` — іс-шара нұсқасы.
- Сұрау шегі: бір IP-ден минутына 60 POST/PATCH.
- Дерек `data/db.json` файлында, бір серверлік процеске арналған.
- Ауа райы координаттары: Қызылорда (44.85, 65.51).

## Docker

    docker compose up --build

Сайт: http://localhost:3000 · Тоқтату: `Ctrl + C`, содан кейін `docker compose down`.
Деректер `data` томында сақталады.

## CI/CD (GitHub Actions)

`.github/workflows/ci.yml`:

1. test — типтерді тексеру және тесттер.
2. docker — образды құрастыру және іске қосып тексеру.
3. publish — тек `main` тармағына push болғанда образды GitHub Container Registry-ге жариялау.

Назар аударыңыз: демо токендермен бұл жобаны ашық серверге орналастыруға болмайды.
