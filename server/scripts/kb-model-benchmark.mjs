// @typecheck strict
// Local, offline comparison. Only public, synthetic examples. Both models
// must already be present in Bee Flow's Transformers cache.
import { cpuEmbed } from '../core/embed/cpuEmbed.js';
import { rerankCpu } from '../core/rerank/cpuCrossEncoder.js';
import { relevant, cpuScoreKind } from '../core/kb/retrievalPolicy.js';

const documents = [
    'Employees can take 16 weeks of parental leave after the birth of their child.',
    'De factuur moet binnen dertig dagen na ontvangst worden betaald.',
    'Les frais de déplacement en train sont intégralement remboursés.',
    'Der WLAN-Zugang für Gäste läuft nach acht Stunden ab.',
    '保険の申請には身分証明書が必要です。',
    'Los empleados tienen derecho a veinticinco días de vacaciones por año.',
    'يبدأ العمل في المكتب في الساعة التاسعة صباحا.',
    '密码必须至少包含十二个字符。',
    'Для отмены бронирования необходимо уведомить отель за сутки.',
    'พนักงานสามารถทำงานจากบ้านได้สองวันต่อสัปดาห์',
];
const questions = [
    'Hoe lang mag ik na de geboorte van mijn kind ouderschapsverlof opnemen?',
    'What is the payment deadline for invoices?',
    'Werden Zugtickets für Dienstreisen erstattet?',
    '¿Cuánto dura el acceso wifi para visitantes?',
    'Which document do I need to apply for insurance?',
    'Combien de jours de congés annuels avons-nous ?',
    '何時からオフィスで勤務しますか？',
    'كم حرفا يجب أن تحتوي عليه كلمة المرور؟',
    'Hoe lang vooraf moet ik een hotelreservering annuleren?',
    'How many days per week can I work remotely?',
];
const vectors = await cpuEmbed(documents, { warmup: true, localOnly: true });
const queries = await cpuEmbed(questions, { kind: 'query', warmup: true, localOnly: true });
if (vectors.length !== documents.length || queries.length !== questions.length) throw Error('Missing local embedding model');
let vectorTop1 = 0, rerankedTop1 = 0, retained = 0;
const times = [];
for (const [i, query] of queries.entries()) {
    const order = vectors.map((v, j) => ({ j, score: v.reduce((sum, n, k) => sum + n * query[k], 0) }))
        .sort((a, b) => b.score - a.score);
    if (order[0].j === i) vectorTop1++;
    const start = performance.now();
    const ranked = await rerankCpu(questions[i], order.map(x => documents[x.j]), 10, { warmup: true, localOnly: true });
    if (!ranked.length) throw Error('Missing local reranker or inference failed');
    if (i) times.push(performance.now() - start);
    if (order[ranked[0].index].j === i) rerankedTop1++;
    const hit = ranked.find(row => order[row.index].j === i);
    console.log(JSON.stringify({ case: i, bestVector: order[0].j, margin: order[0].score - order[1].score, top: order[ranked[0].index].j, score: ranked[0].relevance_score, hit: hit?.relevance_score }));
    if (hit && relevant({ score_kind: cpuScoreKind(ranked.indexOf(hit), hit.index, hit.relevance_score), score: hit.relevance_score }, 0)) retained++;
}
console.log(JSON.stringify({ cases: queries.length, vectorTop1, rerankedTop1, retained, warmRerankMedianMs: times.sort((a,b) => a-b)[4] }));
