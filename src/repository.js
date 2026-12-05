export function repository(execute, { schema = '', order = 'rowid DESC', lock = '' } = {}) {
  const papers = schema + 'papers';
  const attempts = schema + 'attempts';
  const media = schema + 'paper_media';
  async function first(sql, args) {
    return (await execute(sql, args)).rows[0];
  }
  async function list(filter = '') {
    const { rows } = await execute(`SELECT content FROM ${papers}${filter} ORDER BY ${order}`);
    return rows.map((row) => JSON.parse(row.content));
  }
  return {
    published: () => list(" WHERE status = 'published'"),
    papers: () => list(),
    async paper(id, forUpdate = false) {
      const row = await first(`SELECT content FROM ${papers} WHERE id = ?${forUpdate ? lock : ''}`, [id]);
      return row ? JSON.parse(row.content) : null;
    },
    async insertPaper(paper) {
      const result = await execute(
        `INSERT INTO ${papers} (id, status, content) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        [paper.id, paper.status, JSON.stringify(paper)]
      );
      return result.rowCount === 1;
    },
    updatePaper: (paper) => execute(`UPDATE ${papers} SET status = ?, content = ? WHERE id = ?`,
      [paper.status, JSON.stringify(paper), paper.id]),
    insertMedia: (paperId, id, bytes) => execute(
      `INSERT INTO ${media} (paper_id, id, bytes) VALUES (?, ?, ?)`, [paperId, id, bytes]),
    async media(paperId, id) {
      const row = await first(`
        SELECT m.bytes FROM ${media} AS m JOIN ${papers} AS p ON m.paper_id = p.id
        WHERE m.paper_id = ? AND m.id = ? AND p.status = 'published'
      `, [paperId, id]);
      return row?.bytes;
    },
    insertAttempt: (...values) => execute(`
      INSERT INTO ${attempts} (id, paper_id, token_hash, started_at, deadline_at)
      VALUES (?, ?, ?, ?, ?)
    `, values),
    async attempt(id, forUpdate = false) {
      const row = await first(`SELECT * FROM ${attempts} WHERE id = ?${forUpdate ? lock : ''}`, [id]);
      if (!row) return row;
      row.started_at = Number(row.started_at);
      row.deadline_at = Number(row.deadline_at);
      if (row.submitted_at !== null) row.submitted_at = Number(row.submitted_at);
      return row;
    },
    save: (id, responses) => execute(`
      UPDATE ${attempts} SET responses = ?, revision = revision + 1 WHERE id = ? AND submitted_at IS NULL
    `, [JSON.stringify(responses), id]),
    recordViolations: (id, violationIds) => execute(`
      UPDATE ${attempts} SET violation_ids = ?, revision = revision + 1 WHERE id = ?
    `, [JSON.stringify(violationIds), id]),
    finish: (id, submittedAt, result, reason) => execute(`
      UPDATE ${attempts} SET submitted_at = ?, result = ?, completion_reason = ?, revision = revision + 1
      WHERE id = ? AND submitted_at IS NULL
    `, [submittedAt, JSON.stringify(result), reason, id])
  };
}
