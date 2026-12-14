import { PEOPLE, PROJECTS, LINES, NOTES, TASKS } from './model.mts';

// All names and amounts are illustrative. Date columns shift as a unit at install.
export const seedWeek = '2026-03-16';
const ref = ($ref: string) => ({ $ref });

type Task = [string, string, string, number, string, number, string, string?, string?];
function task([title, project, resource, day, start_time, duration, description, priority = 'Normaal', status = 'Gepland']: Task) {
    const tone = priority === 'Spoed' ? 'red' : priority === 'Hoog' ? 'amber' : 'blue';
    return {
        title, project: ref(project), resource: ref(resource), planned: '2026-03-' + day,
        start_time, duration, description, priority, status, tone: status === 'Gereed' ? 'teal' : tone,
    };
}
type Cost = [string, string, string, string, number, number, number, number];
function cost([project, category, title, unit, quantity, price, time_per_unit, hourly_rate]: Cost) {
    return { project: ref(project), category, title, unit, quantity, price, time_per_unit, hourly_rate };
}

export const seed = {
    [PEOPLE]: [
        { $id: 'p1', name: 'Sanne Vos', discipline: 'Montage', capacity: 8 },
        { $id: 'p2', name: 'Jules Bos', discipline: 'Service', capacity: 8 },
        { $id: 'p3', name: 'Mila Steen', discipline: 'Werkvoorbereiding', capacity: 6 },
        { $id: 'p4', name: 'Daan Maas', discipline: 'Elektrotechniek', capacity: 8 },
    ],
    [PROJECTS]: [
        { $id: 'a', name: 'Havenhuis', city: 'Zwolle', client: 'Stadskade', phase: 'Uitvoering', deadline: '2026-03-26', budget: 24000 },
        { $id: 'b', name: 'Parkzicht', city: 'Deventer', client: 'Linde Wonen', phase: 'Voorbereiding', deadline: '2026-04-08', budget: 36500 },
        { $id: 'c', name: 'Atelier West', city: 'Arnhem', client: 'Werkplaats 8', phase: 'Oplevering', deadline: '2026-03-20', budget: 14950 },
        { $id: 'd', name: 'Campus Noord', city: 'Ede', client: 'Stichting Kompas', phase: 'Uitvoering', deadline: '2026-04-17', budget: 48200 },
    ],
    [TASKS]: [
        task(['Ventilatie afstellen', 'a', 'p2', 16, '08:00', 3, 'Meet per ruimte en noteer de waarden.', 'Hoog', 'Bezig']),
        task(['Tekeningen vrijgeven', 'b', 'p3', 16, '09:00', 4, 'Stem revisie C af met de uitvoerder.', 'Normaal', 'Gereed']),
        task(['Leidingwerk plaatsen', 'a', 'p1', 17, '07:30', 5.5, 'Begin op de tweede verdieping. Materiaal ligt in het magazijn.']),
        task(['Lekkage onderzoeken', 'd', 'p1', 17, '13:00', 3, 'Melding bij de pantry op de eerste verdieping.', 'Spoed']),
        task(['Meetrapport opleveren', 'c', 'p2', 18, '10:00', 2, 'Controleer de laatste drie meetpunten en werk het rapport bij.']),
        task(['Materialen bestellen', 'b', 'p3', 18, '08:30', 3, 'Controleer levertijden voor de start van de montage.', 'Hoog']),
        task(['Verlichting aansluiten', 'd', 'p4', 18, '08:00', 7, 'Controleer het schema van de aula en werk de revisie bij.']),
        task(['Technische ruimte afwerken', 'a', 'p1', 19, '07:30', 6, 'Monteer de laatste beugels en breng de labels aan.']),
        task(['Storing nakijken', 'c', 'p2', 19, '13:00', 3.5, 'De thermostaat reageert niet op het ingestelde programma.', 'Hoog']),
        task(['Eindcontrole', 'c', 'p4', 20, '09:00', 4, 'Loop de open punten samen na en leg de afronding vast.']),
        task(['Weekplanning controleren', 'b', 'p3', 20, '10:00', 2, 'Stem de inzet met het team af.']),
        task(['Onderhoudsronde', 'd', 'p2', 23, '09:00', 5, 'Inspecteer de filters en noteer vervangingsadvies.']),
    ],
    [LINES]: [
        cost(['a', 'Ventilatie', 'Ventilatie-unit', 'st', 2, 1450, 4, 78]),
        cost(['a', 'Ventilatie', 'Toevoerkanaal', 'm', 48, 23.75, 0.4, 72]),
        cost(['a', 'Montage', 'Montageset', 'set', 12, 38.5, 0.25, 72]),
        cost(['b', 'Voorbereiding', 'Technisch ontwerp', 'st', 1, 0, 16, 95]),
        cost(['b', 'Elektrotechniek', 'Verdeelkast', 'st', 3, 875, 3.5, 78]),
        cost(['c', 'Service', 'Inregelen en beproeven', 'st', 1, 95, 4, 82]),
        cost(['d', 'Elektrotechniek', 'Ledarmatuur', 'st', 36, 109.95, 0.5, 78]),
    ],
    [NOTES]: [{ body: 'Voor de dagstart de open werkbonnen en bezetting controleren.', day: seedWeek }],
};
