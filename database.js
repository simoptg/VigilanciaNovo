const { createClient } = require("@libsql/client");

let dbInstance = null;

// Getter lazy-loaded para o db
function getDb() {
  if (!dbInstance) {
    if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
      throw new Error('Variáveis de ambiente TURSO_DATABASE_URL e TURSO_AUTH_TOKEN não estão definidas');
    }
    dbInstance = createClient({
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  }
  return dbInstance;
}

// Função para inicializar a base de dados
async function initDatabase() {
  try {
    const client = getDb();
    
    // Criar tabelas - cada uma separadamente pois Turso não permite múltiplas instruções
    await client.execute(`
      CREATE TABLE IF NOT EXISTS professores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        numero_grupo INTEGER NOT NULL,
        disciplina TEXT NOT NULL,
        cargo_id INTEGER,
        email TEXT,
        disponivel INTEGER NOT NULL DEFAULT 1,
        indisponibilidades TEXT NOT NULL DEFAULT ''
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS exames (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        codigo TEXT NOT NULL,
        disciplina TEXT NOT NULL,
        numero_grupo INTEGER NOT NULL,
        fase INTEGER NOT NULL,
        data TEXT NOT NULL,
        hora_inicio TEXT NOT NULL,
        hora_fim TEXT NOT NULL,
        ee TEXT NOT NULL DEFAULT '',
        sp TEXT NOT NULL DEFAULT '',
        ne TEXT NOT NULL DEFAULT ''
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS salas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        capacidade INTEGER NOT NULL
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS exame_salas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        exame_id INTEGER NOT NULL,
        sala_id INTEGER NOT NULL,
        FOREIGN KEY (exame_id) REFERENCES exames(id) ON DELETE CASCADE,
        FOREIGN KEY (sala_id) REFERENCES salas(id) ON DELETE CASCADE
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS vigilancias (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        exame_sala_id INTEGER NOT NULL,
        professor_id INTEGER NOT NULL,
        tipo TEXT NOT NULL CHECK (tipo IN ('vigilante_1', 'vigilante_2', 'suplente')),
        FOREIGN KEY (exame_sala_id) REFERENCES exame_salas(id) ON DELETE CASCADE,
        FOREIGN KEY (professor_id) REFERENCES professores(id) ON DELETE CASCADE
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS cargos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        ordem INTEGER NOT NULL
      )
    `);

    // Tabela de utilizadores para autenticação
    await client.execute(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_login DATETIME,
        is_active INTEGER NOT NULL DEFAULT 1
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at DATETIME NOT NULL,
        revoked_at DATETIME,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);
    await client.execute('CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id)');

    await client.execute(`
      CREATE TABLE IF NOT EXISTS app_settings (
        setting_key TEXT PRIMARY KEY,
        setting_value TEXT NOT NULL,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const userColumns = (await client.execute('PRAGMA table_info(users)')).rows;
    if (!userColumns.some(column => column.name === 'is_primary_admin')) {
      await client.execute('ALTER TABLE users ADD COLUMN is_primary_admin INTEGER NOT NULL DEFAULT 0');
    }
    // Preserve the oldest administrator as the protected account when
    // upgrading an existing installation.
    await client.execute(`
      UPDATE users SET is_primary_admin = 1
      WHERE id = (SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM users WHERE is_primary_admin = 1)
    `);

    // Verificar e adicionar colunas a exames
    const colunasExamesResult = await client.execute('PRAGMA table_info(exames)');
    const colunasExames = colunasExamesResult.rows;
    
    if (!colunasExames.some(coluna => coluna.name === 'ee')) {
      await client.execute("ALTER TABLE exames ADD COLUMN ee TEXT NOT NULL DEFAULT ''");
    }
    if (!colunasExames.some(coluna => coluna.name === 'sp')) {
      await client.execute("ALTER TABLE exames ADD COLUMN sp TEXT NOT NULL DEFAULT ''");
    }
    if (!colunasExames.some(coluna => coluna.name === 'ne')) {
      await client.execute("ALTER TABLE exames ADD COLUMN ne TEXT NOT NULL DEFAULT ''");
    }

    // Verificar e adicionar colunas a professores
    const colunasProfessoresResult = await client.execute('PRAGMA table_info(professores)');
    const colunasProfessores = colunasProfessoresResult.rows;
    
    if (!colunasProfessores.some(coluna => coluna.name === 'cargo_id')) {
      await client.execute('ALTER TABLE professores ADD COLUMN cargo_id INTEGER');
    }
    if (!colunasProfessores.some(coluna => coluna.name === 'email')) {
      await client.execute('ALTER TABLE professores ADD COLUMN email TEXT');
    }
    if (!colunasProfessores.some(coluna => coluna.name === 'disponivel')) {
      await client.execute('ALTER TABLE professores ADD COLUMN disponivel INTEGER NOT NULL DEFAULT 1');
    }
    if (!colunasProfessores.some(coluna => coluna.name === 'indisponibilidades')) {
      await client.execute("ALTER TABLE professores ADD COLUMN indisponibilidades TEXT NOT NULL DEFAULT ''");
    }

    // Inicializar cargos
    const cargosIniciais = [
      'Secretariado',
      'Turmas',
      'Coordenador',
      'Avaliação Interna',
      'Direção',
      'Matrículas',
      'Agrupamento',
      'Horários',
      'Recessão de Portáteis',
      'Enes',
      'Bibliotecária'
    ];

    const maiorOrdemResult = await client.execute('SELECT COALESCE(MAX(ordem), 0) AS ordem FROM cargos');
    const maiorOrdem = maiorOrdemResult.rows[0]?.ordem || 0;

    for (let i = 0; i < cargosIniciais.length; i++) {
      const nome = cargosIniciais[i];
      await client.execute(
        'INSERT INTO cargos (nome, ordem) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM cargos WHERE nome = ?)',
        [nome, Number(maiorOrdem) + i + 1, nome]
      );
    }

    // Atualizar tabela vigilancias se necessário
    const tabelaVigilanciaResult = await client.execute(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'vigilancias'"
    );

    if (tabelaVigilanciaResult.rows.length > 0 && tabelaVigilanciaResult.rows[0].sql?.includes("'vigilante', 'suplente'")) {
      try {
        await client.execute('BEGIN');
        
        await client.execute(`
          CREATE TABLE vigilancias_nova (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            exame_sala_id INTEGER NOT NULL,
            professor_id INTEGER NOT NULL,
            tipo TEXT NOT NULL CHECK (tipo IN ('vigilante_1', 'vigilante_2', 'suplente')),
            FOREIGN KEY (exame_sala_id) REFERENCES exame_salas(id) ON DELETE CASCADE,
            FOREIGN KEY (professor_id) REFERENCES professores(id) ON DELETE CASCADE
          )
        `);
        
        await client.execute(`
          INSERT INTO vigilancias_nova (id, exame_sala_id, professor_id, tipo)
          SELECT
            v.id,
            v.exame_sala_id,
            v.professor_id,
            CASE
              WHEN v.tipo = 'vigilante' AND (
                SELECT COUNT(*)
                FROM vigilancias v2
                WHERE v2.exame_sala_id = v.exame_sala_id
                  AND v2.tipo = 'vigilante'
                  AND v2.id <= v.id
              ) = 1 THEN 'vigilante_1'
              WHEN v.tipo = 'vigilante' THEN 'vigilante_2'
              ELSE v.tipo
            END
          FROM vigilancias v
        `);
        
        await client.execute('DROP TABLE vigilancias');
        
        await client.execute('ALTER TABLE vigilancias_nova RENAME TO vigilancias');
        
        await client.execute('COMMIT');
      } catch (erro) {
        await client.execute('ROLLBACK');
        console.error('Erro ao atualizar tabela vigilancias:', erro);
      }
    }

    console.log('Base de dados inicializada com sucesso');
  } catch (erro) {
    console.error('Erro ao inicializar base de dados:', erro);
    throw erro;
  }
}

// Exportar getDb e initDatabase para o servidor usar
module.exports = { getDb, initDatabase };
