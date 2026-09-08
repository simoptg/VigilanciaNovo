import { createClient } from "@libsql/client";

const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

// Criar tabelas
db.exec(`
  CREATE TABLE IF NOT EXISTS professores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    numero_grupo INTEGER NOT NULL,
    disciplina TEXT NOT NULL,
    cargo_id INTEGER,
    email TEXT,
    disponivel INTEGER NOT NULL DEFAULT 1,
    indisponibilidades TEXT NOT NULL DEFAULT ''
  );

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
  );

  CREATE TABLE IF NOT EXISTS salas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    capacidade INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS exame_salas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exame_id INTEGER NOT NULL,
    sala_id INTEGER NOT NULL,
    FOREIGN KEY (exame_id) REFERENCES exames(id) ON DELETE CASCADE,
    FOREIGN KEY (sala_id) REFERENCES salas(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS vigilancias (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exame_sala_id INTEGER NOT NULL,
    professor_id INTEGER NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('vigilante_1', 'vigilante_2', 'suplente')),
    FOREIGN KEY (exame_sala_id) REFERENCES exame_salas(id) ON DELETE CASCADE,
    FOREIGN KEY (professor_id) REFERENCES professores(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS cargos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    ordem INTEGER NOT NULL
  );
`);

const colunasExames = db.prepare('PRAGMA table_info(exames)').all();
if (!colunasExames.some(coluna => coluna.name === 'ee')) {
  db.exec("ALTER TABLE exames ADD COLUMN ee TEXT NOT NULL DEFAULT ''");
}
if (!colunasExames.some(coluna => coluna.name === 'sp')) {
  db.exec("ALTER TABLE exames ADD COLUMN sp TEXT NOT NULL DEFAULT ''");
}
if (!colunasExames.some(coluna => coluna.name === 'ne')) {
  db.exec("ALTER TABLE exames ADD COLUMN ne TEXT NOT NULL DEFAULT ''");
}

const colunasProfessores = db.prepare('PRAGMA table_info(professores)').all();
if (!colunasProfessores.some(coluna => coluna.name === 'cargo_id')) {
  db.exec('ALTER TABLE professores ADD COLUMN cargo_id INTEGER');
}
if (!colunasProfessores.some(coluna => coluna.name === 'email')) {
  db.exec('ALTER TABLE professores ADD COLUMN email TEXT');
}
if (!colunasProfessores.some(coluna => coluna.name === 'disponivel')) {
  db.exec('ALTER TABLE professores ADD COLUMN disponivel INTEGER NOT NULL DEFAULT 1');
}
if (!colunasProfessores.some(coluna => coluna.name === 'indisponibilidades')) {
  db.exec("ALTER TABLE professores ADD COLUMN indisponibilidades TEXT NOT NULL DEFAULT ''");
}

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
const maiorOrdemCargo = db.prepare('SELECT COALESCE(MAX(ordem), 0) AS ordem FROM cargos').get().ordem;
const inserirCargoInicial = db.prepare(
  'INSERT INTO cargos (nome, ordem) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM cargos WHERE nome = ?)'
);
cargosIniciais.forEach((nome, indice) => {
  inserirCargoInicial.run(nome, Number(maiorOrdemCargo) + indice + 1, nome);
});

// Atualizar instalações existentes que ainda usam o tipo genérico "vigilante".
const tabelaVigilancias = db.prepare(
  "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'vigilancias'"
).get();

if (tabelaVigilancias?.sql.includes("'vigilante', 'suplente'")) {
  db.exec(`
    BEGIN;
    CREATE TABLE vigilancias_nova (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exame_sala_id INTEGER NOT NULL,
      professor_id INTEGER NOT NULL,
      tipo TEXT NOT NULL CHECK (tipo IN ('vigilante_1', 'vigilante_2', 'suplente')),
      FOREIGN KEY (exame_sala_id) REFERENCES exame_salas(id) ON DELETE CASCADE,
      FOREIGN KEY (professor_id) REFERENCES professores(id) ON DELETE CASCADE
    );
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
    FROM vigilancias v;
    DROP TABLE vigilancias;
    ALTER TABLE vigilancias_nova RENAME TO vigilancias;
    COMMIT;
  `);
}

module.exports = db;
