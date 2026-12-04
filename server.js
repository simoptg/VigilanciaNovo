require('dotenv').config();

const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const path = require('path');
const { getDb, initDatabase } = require('./database');
const { authenticateToken, requireAdmin } = require('./auth');
const { router: authRouter, setDb: setAuthDb } = require('./authRoutes');

// Criar wrapper para db que usa getDb() quando necessário
const db = {
  execute: (...args) => getDb().execute(...args)
};

const app = express();
const PORT = process.env.PORT || 3000;

function chaveCifragemEmail() {
  const segredo = process.env.EMAIL_SETTINGS_ENCRYPTION_KEY || process.env.SMTP_SETTINGS_ENCRYPTION_KEY;
  if (!segredo) throw new Error('Defina EMAIL_SETTINGS_ENCRYPTION_KEY no ambiente do servidor.');
  return crypto.createHash('sha256').update(segredo).digest();
}

function cifrarSegredoEmail(segredo) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', chaveCifragemEmail(), iv);
  const cifra = Buffer.concat([cipher.update(segredo, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${cifra.toString('base64url')}`;
}

function decifrarSegredoEmail(valor) {
  const [versao, ivBase64, tagBase64, cifraBase64] = String(valor || '').split(':');
  if (versao !== 'v1' || !ivBase64 || !tagBase64 || !cifraBase64) throw new Error('A credencial de email guardada não pode ser lida. Verifique a chave de cifragem.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', chaveCifragemEmail(), Buffer.from(ivBase64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagBase64, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(cifraBase64, 'base64url')), decipher.final()]).toString('utf8');
}

async function obterConfiguracaoEmail() {
  const resultado = await db.execute("SELECT setting_value FROM app_settings WHERE setting_key = 'smtp'");
  const guardada = resultado.rows[0]?.setting_value;
  const legado = await db.execute("SELECT setting_value FROM app_settings WHERE setting_key = 'resend'");
  const dadosSmtp = guardada ? JSON.parse(guardada) : null;
  const dadosResend = legado.rows[0]?.setting_value ? JSON.parse(legado.rows[0].setting_value) : null;
  const dados = dadosSmtp || dadosResend || {};
  return {
    host: dados.host || process.env.SMTP_HOST || '',
    port: Number(dados.port || process.env.SMTP_PORT || 587),
    secure: dados.secure !== undefined ? Boolean(dados.secure) : String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
    user: dados.user || process.env.SMTP_USER || '',
    from: dados.from || process.env.SMTP_FROM || process.env.SMTP_USER || '',
    password: dados.password ? decifrarSegredoEmail(dados.password) : process.env.SMTP_PASS || '',
    hasPassword: Boolean(dados.password || process.env.SMTP_PASS),
    enabled: (dadosResend?.enabled ?? dados.enabled) !== false
  };
}
// Configuração de CORS
app.use((req, res, next) => {
  const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean);
  if (req.headers.origin && allowedOrigins.includes(req.headers.origin)) {
    res.header('Access-Control-Allow-Origin', req.headers.origin);
    res.header('Vary', 'Origin');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') {
    return allowedOrigins.includes(req.headers.origin) ? res.sendStatus(204) : res.sendStatus(403);
  }
  next();
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let dbInitialized = false;
app.use(async (req, res, next) => {
  if (!dbInitialized) {
    try {
      await initDatabase();
      dbInitialized = true;
    } catch (erro) {
      console.error('Erro ao inicializar base de dados:', erro);
      return res.status(500).json({ erro: 'Erro ao inicializar base de dados' });
    }
  }
  next();
});

// Configurar rotas de autenticação
setAuthDb(db);
app.use('/api/auth', authRouter);
app.use('/api', authenticateToken, requireAdmin);

// Configuração do multer para upload de ficheiros
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB
});

// ==================== PROFESSORES ====================

function normalizarTexto(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function normalizarDisponibilidade(valor) {
  const texto = String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (!texto) return 1;

  if (/^(0|nao|n|false|indispon)/.test(texto)) return 0;
  if (/^(1|sim|s|true|dispon)/.test(texto)) return 1;

  // Mantém o valor por defeito da aplicação para conteúdos vazios ou não reconhecidos.
  return 1;
}

function professorIndisponivel(professor, exame) {
  if (Number(professor.disponivel) === 0) return true;

  const indisponibilidades = normalizarTexto(professor.indisponibilidades);
  if (!indisponibilidades) return false;

  const periodo = exame.hora_inicio < '12:00' ? 'manha' : 'tarde';
  return indisponibilidades.split(';').some(item => {
    const entrada = item.trim();
    if (!entrada) return false;
    const correspondeData = entrada.includes(normalizarTexto(exame.data));
    const correspondeExame = entrada.includes(normalizarTexto(exame.codigo)) ||
      entrada.includes(`exame:${normalizarTexto(exame.id)}`);
    const correspondePeriodo = entrada.includes(periodo);
    return correspondeExame || (correspondeData && (!correspondePeriodo || entrada.includes(periodo)));
  });
}

function embaralhar(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function escolherProfessor(professores, professoresSelecionados, grupo = null, aleatorio = false) {
  let filtrados = professores.filter(professor =>
    !professoresSelecionados.has(professor.id) &&
    (grupo === null || Number(professor.numero_grupo) === grupo)
  );

  if (aleatorio) {
    if (filtrados.length === 0) return null;

    // Os docentes sem cargo têm prioridade. Quando não existem elegíveis sem
    // cargo, recorre-se aos cargos de maior ordem.
    const semCargo = filtrados.filter(professor => professor.cargo_id === null);
    if (semCargo.length > 0) {
      filtrados = semCargo;
    } else {
      const maiorOrdemCargo = Math.max(
        ...filtrados.map(professor => Number(professor.cargo_ordem || 0))
      );
      filtrados = filtrados.filter(professor =>
        Number(professor.cargo_ordem || 0) === maiorOrdemCargo
      );
    }

    const menorNumeroDeVigilancias = Math.min(
      ...filtrados.map(professor => Number(professor.vigilancias_realizadas || 0))
    );
    const menosUtilizados = filtrados.filter(professor =>
      Number(professor.vigilancias_realizadas || 0) === menorNumeroDeVigilancias
    );
    return embaralhar(menosUtilizados)[0] || null;
  }

  return filtrados.sort((a, b) => {
    const cargoA = a.cargo_id === null ? 0 : 1;
    const cargoB = b.cargo_id === null ? 0 : 1;
    if (cargoA !== cargoB) return cargoA - cargoB;

    const ordemA = Number(a.cargo_ordem || 0);
    const ordemB = Number(b.cargo_ordem || 0);
    if (ordemA !== ordemB) return ordemB - ordemA;

    const vigilanciasA = Number(a.vigilancias_realizadas || 0);
    const vigilanciasB = Number(b.vigilancias_realizadas || 0);
    if (vigilanciasA !== vigilanciasB) return vigilanciasA - vigilanciasB;
    return a.nome.localeCompare(b.nome);
  })[0];
}

// Importar professores de ficheiro Excel
app.post('/api/professores/importar', upload.single('ficheiro'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ erro: 'Nenhum ficheiro enviado.' });
    }

    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const dados = XLSX.utils.sheet_to_json(sheet, { header: 1 });

    // Procurar linha de cabeçalho
    let linhaCabecalho = -1;
    let colNome = -1, colGrupo = -1, colDisciplina = -1;
    let colCargo = -1, colEmail = -1, colDisponivel = -1;

    for (let i = 0; i < Math.min(dados.length, 10); i++) {
      const linha = dados[i];
      if (!linha) continue;
      const texto = linha.map(c => String(c || '').toLowerCase().trim());

      const idxNome = texto.findIndex(c => c.includes('nome'));

      // Grupo: coluna com "grupo" mas SEM "disciplina" (ex: "Nº Grupo", "Grupo Disciplinar" causa conflito)
      let idxGrupo = texto.findIndex(c => c.includes('grupo') && !c.includes('disciplina'));
      if (idxGrupo === -1) idxGrupo = texto.findIndex(c => c.includes('grupo'));

      // Disciplina: coluna com "disciplina" mas SEM "grupo" (evita "Grupo Disciplinar" da coluna do grupo)
      let idxDisc = texto.findIndex(c => c.includes('disciplina') && !c.includes('grupo'));
      if (idxDisc === -1) idxDisc = texto.findIndex(c => c.includes('disciplina'));

      const idxCargo = texto.findIndex(c => c.includes('cargo') || c.includes('funcao') || c.includes('função'));
      const idxEmail = texto.findIndex(c => c.includes('email') || c.includes('e-mail') || c.includes('mail'));
      const idxDisponivel = texto.findIndex(c => {
        const cabecalho = normalizarTexto(c);
        return !cabecalho.includes('indispon') &&
          (cabecalho.includes('disponivel') || cabecalho.includes('disponibilidade'));
      });

      if (idxNome >= 0 && idxGrupo >= 0 && idxDisc >= 0 && idxGrupo !== idxDisc) {
        linhaCabecalho = i;
        colNome = idxNome;
        colGrupo = idxGrupo;
        colDisciplina = idxDisc;
        colCargo = idxCargo;
        colEmail = idxEmail;
        colDisponivel = idxDisponivel;
        break;
      }
    }

    if (linhaCabecalho === -1) {
      return res.status(400).json({ erro: 'Não foi possível encontrar o cabeçalho com as colunas: Nome, Grupo, Disciplina.' });
    }

    const cargosResult = await db.execute('SELECT id, nome FROM cargos');
    const cargos = cargosResult.rows;
    const cargosPorNome = new Map(cargos.map(cargo => [normalizarTexto(cargo.nome), cargo.id]));
    let importados = 0;
    let ignorados = 0;
    let cargosNaoEncontrados = 0;
    let disponiveis = 0;
    let indisponiveis = 0;

    try {
      for (let i = linhaCabecalho + 1; i < dados.length; i++) {
        const linha = dados[i];
        if (!linha) continue;

        const nome = String(linha[colNome] || '').trim();
        const grupo = parseInt(linha[colGrupo]);
        const disciplina = String(linha[colDisciplina] || '').trim();
        const cargoNome = colCargo >= 0 ? String(linha[colCargo] || '').trim() : '';
        const email = colEmail >= 0 ? String(linha[colEmail] || '').trim() : '';
        const disponivel = colDisponivel >= 0 ? normalizarDisponibilidade(linha[colDisponivel]) : 1;
        const cargoId = cargoNome ? cargosPorNome.get(normalizarTexto(cargoNome)) || null : null;

        if (!nome || isNaN(grupo) || !disciplina) {
          ignorados++;
          continue;
        }

        if (cargoNome && !cargoId) cargosNaoEncontrados++;

        await db.execute(
          'INSERT INTO professores (nome, numero_grupo, disciplina, cargo_id, email, disponivel) VALUES (?, ?, ?, ?, ?, ?)',
          [nome, grupo, disciplina, cargoId, email || null, disponivel]
        );
        importados++;
        if (disponivel) disponiveis++;
        else indisponiveis++;
      }
    } catch (e) {
      throw e;
    }

    res.json({
      sucesso: true,
      importados,
      ignorados,
      cargosNaoEncontrados,
      disponibilidade: {
        colunaEncontrada: colDisponivel >= 0,
        disponiveis,
        indisponiveis
      }
    });
  } catch (erro) {
    console.error(erro);
    res.status(500).json({ erro: 'Erro ao importar ficheiro: ' + erro.message });
  }
});

// Criar professor manualmente
app.post('/api/professores', async (req, res) => {
  const { nome, numero_grupo, disciplina, cargoId, email, disponivel, indisponibilidades } = req.body;

  if (!nome || !numero_grupo || !disciplina) {
    return res.status(400).json({ erro: 'Nome, número do grupo e disciplina são obrigatórios.' });
  }

  const cargoCheckResult = await db.execute('SELECT 1 FROM cargos WHERE id = ?', [cargoId]);
  if (cargoId && cargoCheckResult.rows.length === 0) {
    return res.status(400).json({ erro: 'Cargo não encontrado.' });
  }

  const emailNormalizado = typeof email === 'string' ? email.trim() : '';
  const disponivelNormalizado = disponivel === false || disponivel === 0 ? 0 : 1;
  const indisponibilidadesNormalizadas = typeof indisponibilidades === 'string' ? indisponibilidades.trim() : '';

  const resultado = await db.execute(
    'INSERT INTO professores (nome, numero_grupo, disciplina, cargo_id, email, disponivel, indisponibilidades) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [nome.trim(), numero_grupo, disciplina.trim(), cargoId || null, emailNormalizado || null, disponivelNormalizado, indisponibilidadesNormalizadas]
  );

  res.json({ sucesso: true, id: resultado.lastInsertRowid });
});

// Listar professores
app.get('/api/professores', async (req, res) => {
  const result = await db.execute(`
    SELECT p.*, c.nome AS cargo_nome
    FROM professores p
    LEFT JOIN cargos c ON c.id = p.cargo_id
    ORDER BY p.nome
  `);
  res.json(result.rows);
});

// Editar professor
app.put('/api/professores/:id', async (req, res) => {
  const { nome, numero_grupo, disciplina, cargoId, email, disponivel, indisponibilidades } = req.body;

  if (!nome || !numero_grupo || !disciplina) {
    return res.status(400).json({ erro: 'Nome, número do grupo e disciplina são obrigatórios.' });
  }

  const cargoCheckResult = await db.execute('SELECT 1 FROM cargos WHERE id = ?', [cargoId]);
  if (cargoId && cargoCheckResult.rows.length === 0) {
    return res.status(400).json({ erro: 'Cargo não encontrado.' });
  }

  const emailNormalizado = typeof email === 'string' ? email.trim() : '';
  const disponivelNormalizado = disponivel === false || disponivel === 0 ? 0 : 1;
  const indisponibilidadesNormalizadas = typeof indisponibilidades === 'string' ? indisponibilidades.trim() : '';

  const resultado = await db.execute(
    'UPDATE professores SET nome = ?, numero_grupo = ?, disciplina = ?, cargo_id = ?, email = ?, disponivel = ?, indisponibilidades = ? WHERE id = ?',
    [nome.trim(), numero_grupo, disciplina.trim(), cargoId || null, emailNormalizado || null, disponivelNormalizado, indisponibilidadesNormalizadas, req.params.id]
  );

  if (resultado.changes === 0) {
    return res.status(404).json({ erro: 'Professor não encontrado.' });
  }

  res.json({ sucesso: true });
});

app.patch('/api/professores/:id', async (req, res) => {
  const professorResult = await db.execute('SELECT * FROM professores WHERE id = ?', [req.params.id]);
  const professor = professorResult.rows[0];
  if (!professor) return res.status(404).json({ erro: 'Professor não encontrado.' });

  const disponivel = req.body.disponivel === true || req.body.disponivel === 1 ? 1 : 0;
  const indisponibilidades = typeof req.body.indisponibilidades === 'string'
    ? req.body.indisponibilidades.trim()
    : professor.indisponibilidades || '';
  
  await db.execute('UPDATE professores SET disponivel = ?, indisponibilidades = ? WHERE id = ?',
    [disponivel, indisponibilidades, req.params.id]);
  res.json({ sucesso: true });
});

// Apagar professor
app.delete('/api/professores/:id', async (req, res) => {
  const resultado = await db.execute('DELETE FROM professores WHERE id = ?', [req.params.id]);
  if (resultado.changes === 0) {
    return res.status(404).json({ erro: 'Professor não encontrado.' });
  }
  res.json({ sucesso: true });
});

// Apagar todos os professores
app.delete('/api/professores', async (req, res) => {
  await db.execute('DELETE FROM professores');
  res.json({ sucesso: true });
});

// ==================== EXAMES ====================

// Criar exame
app.post('/api/exames', async (req, res) => {
  const { codigo, disciplina, numero_grupo, fase, data, hora_inicio, hora_fim, ee, sp, ne } = req.body;

  if (!codigo || !disciplina || !numero_grupo || !fase || !data || !hora_inicio) {
    return res.status(400).json({ erro: 'Todos os campos são obrigatórios.' });
  }

  if (fase !== 1 && fase !== 2) {
    return res.status(400).json({ erro: 'A fase deve ser 1 ou 2.' });
  }

  if (hora_fim && hora_fim <= hora_inicio) {
    return res.status(400).json({ erro: 'A hora de fim deve ser posterior à hora de início.' });
  }

  const resultado = await db.execute(
    'INSERT INTO exames (codigo, disciplina, numero_grupo, fase, data, hora_inicio, hora_fim, ee, sp, ne) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [codigo, disciplina, numero_grupo, fase, data, hora_inicio, hora_fim || '', ee ? '✕' : '', sp ? '✕' : '', ne ? '✕' : '']
  );

  res.json({ sucesso: true, id: resultado.lastInsertRowid });
});

// Listar exames
app.get('/api/exames', async (req, res) => {
  const result = await db.execute('SELECT * FROM exames ORDER BY data, hora_inicio');
  res.json(result.rows);
});

// Obter um exame específico
app.get('/api/exames/:id', async (req, res) => {
  const result = await db.execute('SELECT * FROM exames WHERE id = ?', [req.params.id]);
  const exame = result.rows[0];
  if (!exame) {
    return res.status(404).json({ erro: 'Exame não encontrado.' });
  }
  res.json(exame);
});

// ==================== CARGOS ====================

app.get('/api/cargos', async (req, res) => {
  const result = await db.execute('SELECT * FROM cargos ORDER BY ordem ASC, nome ASC');
  res.json(result.rows);
});

app.post('/api/cargos', async (req, res) => {
  const nome = typeof req.body.nome === 'string' ? req.body.nome.trim() : '';
  const ordem = Number(req.body.ordem);

  if (!nome || !Number.isInteger(ordem) || ordem < 1) {
    return res.status(400).json({ erro: 'Nome e ordem numérica positiva são obrigatórios.' });
  }
  const resultado = await db.execute('INSERT INTO cargos (nome, ordem) VALUES (?, ?)', [nome, ordem]);
  res.json({ sucesso: true, id: resultado.lastInsertRowid });
});

app.put('/api/cargos/reordenar', async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ erro: 'A nova ordem dos cargos é obrigatória.' });
  }
  try {
    for (let indice = 0; indice < ids.length; indice++) {
      await db.execute('UPDATE cargos SET ordem = ? WHERE id = ?', [indice + 1, ids[indice]]);
    }
    res.json({ sucesso: true });
  } catch (erro) {
    throw erro;
  }
});

app.delete('/api/cargos/:id', async (req, res) => {
  try {
    const resultado = await db.execute('DELETE FROM cargos WHERE id = ?', [req.params.id]);
    if (resultado.changes === 0) {
      return res.status(404).json({ erro: 'Cargo não encontrado.' });
    }
    await db.execute('UPDATE professores SET cargo_id = NULL WHERE cargo_id = ?', [req.params.id]);
    res.json({ sucesso: true });
  } catch (erro) {
    throw erro;
  }
});

async function validarAlteracaoExame(exameId, exameProposto) {
  const salasEmConflitResult = await db.execute(`
    SELECT s.nome AS sala_nome, e.codigo, e.disciplina
    FROM exame_salas es_atual
    JOIN salas s ON s.id = es_atual.sala_id
    JOIN exame_salas es_outro ON es_outro.sala_id = es_atual.sala_id
    JOIN exames e ON e.id = es_outro.exame_id
    WHERE es_atual.exame_id = ?
      AND e.id != ?
      AND e.data = ?
      AND e.hora_inicio = ?
    LIMIT 1
  `, [exameId, exameId, exameProposto.data, exameProposto.hora_inicio]);
  
  const salasEmConflito = salasEmConflitResult.rows[0];

  if (salasEmConflito) {
    return `A sala ${salasEmConflito.sala_nome} já está atribuída ao exame ${salasEmConflito.codigo} — ${salasEmConflito.disciplina} no novo dia e horário.`;
  }

  const vigilanciasResult = await db.execute(`
    SELECT v.exame_sala_id, v.tipo, p.id AS professor_id, p.nome AS professor_nome,
      p.numero_grupo, p.disponivel, p.indisponibilidades
    FROM vigilancias v
    JOIN exame_salas es ON es.id = v.exame_sala_id
    JOIN professores p ON p.id = v.professor_id
    WHERE es.exame_id = ?
  `, [exameId]);

  const vigilancias = vigilanciasResult.rows;

  for (const vigilancia of vigilancias) {
    if (professorIndisponivel(vigilancia, exameProposto)) {
      return `${vigilancia.professor_nome} está indisponível para o novo exame.`;
    }
    if (Number(vigilancia.numero_grupo) === Number(exameProposto.numero_grupo) && Number(vigilancia.numero_grupo) !== 910) {
      return `${vigilancia.professor_nome} pertence ao grupo disciplinar do novo exame e não pode manter a vigilância.`;
    }

    const conflitResult = await db.execute(`
      SELECT e.codigo, e.disciplina, s.nome AS sala_nome
      FROM vigilancias v
      JOIN exame_salas es ON es.id = v.exame_sala_id
      JOIN exames e ON e.id = es.exame_id
      JOIN salas s ON s.id = es.sala_id
      WHERE v.professor_id = ?
        AND e.id != ?
        AND e.data = ?
        AND (
          e.hora_inicio = ?
          OR (e.hora_inicio < '12:00' AND ? >= '12:00')
          OR (e.hora_inicio >= '12:00' AND ? < '12:00')
        )
      LIMIT 1
    `, [vigilancia.professor_id, exameId, exameProposto.data, exameProposto.hora_inicio, exameProposto.hora_inicio, exameProposto.hora_inicio]);

    const conflito = conflitResult.rows[0];
    if (conflito) {
      return `${vigilancia.professor_nome} já está atribuído ao exame ${conflito.codigo} — ${conflito.disciplina}, na sala ${conflito.sala_nome}, no novo horário.`;
    }
  }

  if (exameProposto.ee) {
    const vigilantesPorSala = new Map();
    for (const vigilancia of vigilancias.filter(v => ['vigilante_1', 'vigilante_2'].includes(v.tipo))) {
      const vigilantes = vigilantesPorSala.get(vigilancia.exame_sala_id) || [];
      vigilantes.push(vigilancia);
      vigilantesPorSala.set(vigilancia.exame_sala_id, vigilantes);
    }

    for (const vigilantes of vigilantesPorSala.values()) {
      const salaCompleta = new Set(vigilantes.map(v => v.tipo)).size === 2;
      const temGrupo910 = vigilantes.some(v => Number(v.numero_grupo) === 910);
      if (salaCompleta && !temGrupo910) {
        return 'Num exame com EE, um dos vigilantes de cada sala tem de pertencer ao grupo 910.';
      }
    }
  }

  return null;
}

// Editar exame
app.put('/api/exames/:id', async (req, res) => {
  const { codigo, disciplina, numero_grupo, fase, data, hora_inicio, hora_fim, ee, sp, ne } = req.body;

  if (!codigo || !disciplina || !numero_grupo || !fase || !data || !hora_inicio) {
    return res.status(400).json({ erro: 'Todos os campos obrigatórios devem ser preenchidos.' });
  }
  if (fase !== 1 && fase !== 2) {
    return res.status(400).json({ erro: 'A fase deve ser 1 ou 2.' });
  }
  if (hora_fim && hora_fim <= hora_inicio) {
    return res.status(400).json({ erro: 'A hora de fim deve ser posterior à hora de início.' });
  }

  const exameAtualResult = await db.execute('SELECT id FROM exames WHERE id = ?', [req.params.id]);
  const exameAtual = exameAtualResult.rows[0];
  if (!exameAtual) {
    return res.status(404).json({ erro: 'Exame não encontrado.' });
  }

  const erroDistribuicao = await validarAlteracaoExame(exameAtual.id, {
    id: exameAtual.id,
    codigo: codigo.trim(),
    numero_grupo,
    data,
    hora_inicio,
    ee: Boolean(ee)
  });
  if (erroDistribuicao) {
    return res.status(400).json({ erro: erroDistribuicao });
  }

  const resultado = await db.execute(`
    UPDATE exames
    SET codigo = ?, disciplina = ?, numero_grupo = ?, fase = ?, data = ?, hora_inicio = ?, hora_fim = ?, ee = ?, sp = ?, ne = ?
    WHERE id = ?
  `, [codigo.trim(), disciplina.trim(), numero_grupo, fase, data, hora_inicio, hora_fim || '', ee ? '✕' : '', sp ? '✕' : '', ne ? '✕' : '', req.params.id]);

  res.json({ sucesso: true });
});

// Apagar exame
app.delete('/api/exames/:id', async (req, res) => {
  const resultado = await db.execute('DELETE FROM exames WHERE id = ?', [req.params.id]);
  if (resultado.changes === 0) {
    return res.status(404).json({ erro: 'Exame não encontrado.' });
  }
  res.json({ sucesso: true });
});

// ==================== SALAS ====================

// Criar sala
app.post('/api/salas', async (req, res) => {
  const { nome, capacidade } = req.body;

  if (!nome || !capacidade) {
    return res.status(400).json({ erro: 'Nome e capacidade são obrigatórios.' });
  }

  const resultado = await db.execute('INSERT INTO salas (nome, capacidade) VALUES (?, ?)', [nome, capacidade]);
  res.json({ sucesso: true, id: resultado.lastInsertRowid });
});

// Listar salas
app.get('/api/salas', async (req, res) => {
  const result = await db.execute('SELECT * FROM salas ORDER BY nome');
  res.json(result.rows);
});

// Apagar sala
app.delete('/api/salas/:id', async (req, res) => {
  const resultado = await db.execute('DELETE FROM salas WHERE id = ?', [req.params.id]);
  if (resultado.changes === 0) {
    return res.status(404).json({ erro: 'Sala não encontrada.' });
  }
  res.json({ sucesso: true });
});

// ==================== ATRIBUIÇÃO DE SALAS A EXAMES ====================

// Atribuir sala a exame
app.post('/api/exames/:exameId/salas', async (req, res) => {
  const { salaId } = req.body;

  const exameResult = await db.execute('SELECT * FROM exames WHERE id = ?', [req.params.exameId]);
  const exame = exameResult.rows[0];
  if (!exame) {
    return res.status(404).json({ erro: 'Exame não encontrado.' });
  }

  const salaResult = await db.execute('SELECT * FROM salas WHERE id = ?', [salaId]);
  const sala = salaResult.rows[0];
  if (!sala) {
    return res.status(404).json({ erro: 'Sala não encontrada.' });
  }

  const existeResult = await db.execute('SELECT * FROM exame_salas WHERE exame_id = ? AND sala_id = ?', [req.params.exameId, salaId]);
  if (existeResult.rows.length > 0) {
    return res.status(400).json({ erro: 'Esta sala já está atribuída a este exame.' });
  }

  // Verificar se a sala está atribuída a outro exame com sobreposição de data/hora
  const conflitoResult = await db.execute(`
    SELECT e.codigo, e.disciplina, e.data, e.hora_inicio, s.nome as sala_nome
    FROM exame_salas es
    JOIN exames e ON e.id = es.exame_id
    JOIN salas s ON s.id = es.sala_id
    WHERE es.sala_id = ?
      AND e.id != ?
      AND e.data = ?
      AND e.hora_inicio = ?
  `, [salaId, req.params.exameId, exame.data, exame.hora_inicio]);

  const conflito = conflitoResult.rows[0];
  if (conflito) {
    return res.status(400).json({
      erro: `A sala ${conflito.sala_nome} já está atribuída ao exame ${conflito.codigo} — ${conflito.disciplina} no dia ${conflito.data} às ${conflito.hora_inicio}. Não pode ser atribuída a exames no mesmo dia e horário.`
    });
  }

  const resultado = await db.execute('INSERT INTO exame_salas (exame_id, sala_id) VALUES (?, ?)', [req.params.exameId, salaId]);
  res.json({ sucesso: true, id: resultado.lastInsertRowid });
});

// Listar salas de um exame
app.get('/api/exames/:exameId/salas', async (req, res) => {
  const result = await db.execute(`
    SELECT s.*, es.id as exame_sala_id
    FROM exame_salas es
    JOIN salas s ON s.id = es.sala_id
    WHERE es.exame_id = ?
    ORDER BY s.nome
  `, [req.params.exameId]);
  res.json(result.rows);
});

// Listar apenas salas livres na data e hora de um exame
app.get('/api/exames/:exameId/salas-disponiveis', async (req, res) => {
  const exameResult = await db.execute('SELECT data, hora_inicio FROM exames WHERE id = ?', [req.params.exameId]);
  const exame = exameResult.rows[0];
  if (!exame) {
    return res.status(404).json({ erro: 'Exame não encontrado.' });
  }

  const result = await db.execute(`
    SELECT s.*
    FROM salas s
    WHERE NOT EXISTS (
      SELECT 1
      FROM exame_salas es
      JOIN exames e ON e.id = es.exame_id
      WHERE es.sala_id = s.id
        AND e.data = ?
        AND e.hora_inicio = ?
    )
    ORDER BY s.nome
  `, [exame.data, exame.hora_inicio]);

  res.json(result.rows);
});

// Remover sala de exame
app.delete('/api/exames/:exameId/salas/:exameSalaId', async (req, res) => {
  const resultado = await db.execute('DELETE FROM exame_salas WHERE id = ? AND exame_id = ?', [req.params.exameSalaId, req.params.exameId]);
  if (resultado.changes === 0) {
    return res.status(404).json({ erro: 'Atribuição não encontrada.' });
  }
  res.json({ sucesso: true });
});

// ==================== DISTRIBUIÇÃO DE VIGILÂNCIAS ====================

// Distribuir vigilâncias automaticamente para um exame
app.post('/api/exames/:exameId/distribuir', async (req, res) => {
  const exameResult = await db.execute('SELECT * FROM exames WHERE id = ?', [req.params.exameId]);
  const exame = exameResult.rows[0];
  if (!exame) {
    return res.status(404).json({ erro: 'Exame não encontrado.' });
  }

  const salasResult = await db.execute(`
    SELECT es.id as exame_sala_id, s.nome as sala_nome, s.capacidade
    FROM exame_salas es
    JOIN salas s ON s.id = es.sala_id
    WHERE es.exame_id = ?
    ORDER BY s.nome
  `, [req.params.exameId]);

  const salas = salasResult.rows;
  if (salas.length === 0) {
    return res.status(400).json({ erro: 'Este exame não tem salas atribuídas.' });
  }

  // Professores elegíveis: não pertencem ao grupo disciplinar do exame
  const funcoes = ['vigilante_1', 'vigilante_2', 'suplente'];
  const vigilanciasExistentesResult = await db.execute(`
    SELECT v.exame_sala_id, v.professor_id, v.tipo, p.numero_grupo AS professor_grupo
    FROM vigilancias v
    JOIN exame_salas es ON es.id = v.exame_sala_id
    JOIN professores p ON p.id = v.professor_id
    WHERE es.exame_id = ?
  `, [req.params.exameId]);

  const vigilanciasExistentes = vigilanciasExistentesResult.rows;
  const funcoesExistentes = new Set(vigilanciasExistentes.map(v => `${v.exame_sala_id}:${v.tipo}`));
  const professoresJaAtribuidos = new Set(vigilanciasExistentes.map(v => v.professor_id));
  const funcoesEmFalta = salas.flatMap(sala =>
    funcoes
      .filter(tipo => !funcoesExistentes.has(`${sala.exame_sala_id}:${tipo}`))
      .map(tipo => ({ exame_sala_id: sala.exame_sala_id, tipo }))
  );

  // Um professor não pode ser reutilizado no período oposto do mesmo dia.
  const professoresOcupadosResult = await db.execute(`
    SELECT DISTINCT v.professor_id
    FROM vigilancias v
    JOIN exame_salas es ON es.id = v.exame_sala_id
    JOIN exames e ON e.id = es.exame_id
    WHERE e.id != ?
      AND e.data = ?
      AND (
        e.hora_inicio = ?
        OR (e.hora_inicio < '12:00' AND ? >= '12:00')
        OR (e.hora_inicio >= '12:00' AND ? < '12:00')
      )
  `, [req.params.exameId, exame.data, exame.hora_inicio, exame.hora_inicio, exame.hora_inicio]);

  const professoresOcupados = new Set(professoresOcupadosResult.rows.map(v => v.professor_id));

  const professoresResult = await db.execute(`
    SELECT p.*, c.nome AS cargo_nome, c.ordem AS cargo_ordem,
      (
        SELECT COUNT(*)
        FROM vigilancias v_total
        WHERE v_total.professor_id = p.id
      ) AS vigilancias_realizadas
    FROM professores p
    LEFT JOIN cargos c ON c.id = p.cargo_id
    WHERE p.numero_grupo != ? OR p.numero_grupo = 910
  `, [exame.numero_grupo]);

  const professores = professoresResult.rows.filter(professor =>
    !professoresJaAtribuidos.has(professor.id) &&
    !professoresOcupados.has(professor.id) &&
    !professorIndisponivel(professor, exame)
  );

  const atribuicoes = [];
  const funcoesRestantes = [...funcoesEmFalta];
  const professoresSelecionados = new Set();

  if (exame.ee) {
    for (const sala of salas) {
      const vigilantesDaSala = vigilanciasExistentes.filter(v =>
        v.exame_sala_id === sala.exame_sala_id && ['vigilante_1', 'vigilante_2'].includes(v.tipo)
      );
      const temGrupo910 = vigilantesDaSala.some(v => Number(v.professor_grupo) === 910);
      if (temGrupo910) continue;

      const vagaVigilante = funcoesRestantes.find(funcao =>
        funcao.exame_sala_id === sala.exame_sala_id && ['vigilante_1', 'vigilante_2'].includes(funcao.tipo)
      );
      if (!vagaVigilante) {
        return res.status(400).json({
          erro: `A sala ${sala.sala_nome} já tem os dois vigilantes sem nenhum professor do grupo 910. Corrija a atribuição manualmente.`
        });
      }

      const professor910 = escolherProfessor(professores, professoresSelecionados, 910, true);
      if (!professor910) {
        return res.status(400).json({
          erro: `Não existe professor disponível do grupo 910 para a sala ${sala.sala_nome}.`
        });
      }

      atribuicoes.push({ ...vagaVigilante, professor_id: professor910.id });
      professoresSelecionados.add(professor910.id);
      funcoesRestantes.splice(funcoesRestantes.indexOf(vagaVigilante), 1);
    }
  }

  const totalNecessarios = funcoesRestantes.length;

  const professoresDisponiveis = professores.filter(professor => !professoresSelecionados.has(professor.id));
  if (professoresDisponiveis.length < totalNecessarios) {
    return res.status(400).json({
      erro: `Professores insuficientes. São necessários ${totalNecessarios} para preencher as funções em falta, mas existem apenas ${professoresDisponiveis.length} professores elegíveis e sem conflito de horário.`
    });
  }

  try {
    // Mapa de salas que já têm um professor do grupo 910 atribuído
    const salasComGrupo910 = new Set();
    for (const v of vigilanciasExistentes) {
      if (Number(v.professor_grupo) === 910 && ['vigilante_1', 'vigilante_2'].includes(v.tipo)) {
        salasComGrupo910.add(v.exame_sala_id);
      }
    }
    for (const a of atribuicoes) {
      const prof = professores.find(p => p.id === a.professor_id);
      if (prof && Number(prof.numero_grupo) === 910 && ['vigilante_1', 'vigilante_2'].includes(a.tipo)) {
        salasComGrupo910.add(a.exame_sala_id);
      }
    }

    for (const funcao of funcoesRestantes) {
      let professoresParaEscolha = professores.filter(p => !professoresSelecionados.has(p.id));

      // Se a função for de vigilante e a sala já tem um professor do grupo 910,
      // excluir outros professores do grupo 910 da escolha
      if (['vigilante_1', 'vigilante_2'].includes(funcao.tipo) && salasComGrupo910.has(funcao.exame_sala_id)) {
        professoresParaEscolha = professoresParaEscolha.filter(p => Number(p.numero_grupo) !== 910);
      }

      const professor = escolherProfessor(professoresParaEscolha, new Set(), null, true);
      if (!professor) {
        throw new Error('Não foi possível equilibrar a distribuição das vigilâncias.');
      }
      atribuicoes.push({ ...funcao, professor_id: professor.id });
      professoresSelecionados.add(professor.id);
      professor.vigilancias_realizadas = Number(professor.vigilancias_realizadas || 0) + 1;

      if (Number(professor.numero_grupo) === 910 && ['vigilante_1', 'vigilante_2'].includes(funcao.tipo)) {
        salasComGrupo910.add(funcao.exame_sala_id);
      }
    }

    for (const atribuicao of atribuicoes) {
      await db.execute('INSERT INTO vigilancias (exame_sala_id, professor_id, tipo) VALUES (?, ?, ?)',
        [atribuicao.exame_sala_id, atribuicao.professor_id, atribuicao.tipo]);
    }

    res.json({
      sucesso: true,
      salas_distribuidas: salas.length,
      vigilancias_preservadas: vigilanciasExistentes.length,
      vigilancias_adicionadas: atribuicoes.length,
      professores_utilizados: atribuicoes.length
    });
  } catch (e) {
    throw e;
  }
});

// Ver vigilâncias de um exame
app.get('/api/exames/:exameId/vigilancias', async (req, res) => {
  const result = await db.execute(`
    SELECT
      v.id,
      v.professor_id,
      v.tipo,
      p.nome as professor_nome,
      p.numero_grupo as professor_grupo,
      p.disciplina as professor_disciplina,
      s.nome as sala_nome,
      s.capacidade as sala_capacidade
    FROM vigilancias v
    JOIN exame_salas es ON es.id = v.exame_sala_id
    JOIN salas s ON s.id = es.sala_id
    JOIN professores p ON p.id = v.professor_id
    WHERE es.exame_id = ?
    ORDER BY s.nome, v.tipo
  `, [req.params.exameId]);

  res.json(result.rows);
});

// Dias que têm vigilâncias atribuídas, para preencher o seletor da listagem
app.get('/api/listagens-vigilancias/dias', async (req, res) => {
  const result = await db.execute(`
    SELECT DISTINCT e.data
    FROM vigilancias v
    JOIN exame_salas es ON es.id = v.exame_sala_id
    JOIN exames e ON e.id = es.exame_id
    ORDER BY e.data
  `);
  const dias = result.rows.map(linha => linha.data);
  res.json(dias);
});

// Listagem diária para assinatura dos vigilantes e suplentes
app.get('/api/listagens-vigilancias', async (req, res) => {
  const periodo = req.query.periodo === 'todos' || req.query.periodo === 'intervalo' ? req.query.periodo : 'dia';
  const data = typeof req.query.data === 'string' ? req.query.data.trim() : '';
  const dataInicio = typeof req.query.dataInicio === 'string' ? req.query.dataInicio.trim() : '';
  const dataFim = typeof req.query.dataFim === 'string' ? req.query.dataFim.trim() : '';
  const formatoDataValido = valor => /^\d{4}-\d{2}-\d{2}$/.test(valor);
  if ((periodo === 'dia' && !formatoDataValido(data)) ||
      (periodo === 'intervalo' && (!formatoDataValido(dataInicio) || !formatoDataValido(dataFim) || dataInicio > dataFim))) {
    return res.status(400).json({ erro: 'Indique um dia ou intervalo de datas válido para a listagem.' });
  }
  const filtroData = periodo === 'dia' ? 'WHERE e.data = ?' : periodo === 'intervalo' ? 'WHERE e.data BETWEEN ? AND ?' : '';
  const parametrosData = periodo === 'dia' ? [data] : periodo === 'intervalo' ? [dataInicio, dataFim] : [];
  const professorIdParam = req.query.professorId;
  const professorId = professorIdParam !== undefined && professorIdParam !== '' && !Number.isNaN(Number(professorIdParam))
    ? Number(professorIdParam)
    : null;

  const result = await db.execute(`
    SELECT
      v.id,
      v.professor_id,
      v.tipo,
      e.data,
      e.codigo AS exame_codigo,
      e.disciplina AS exame_disciplina,
      e.hora_inicio,
      e.hora_fim,
      s.nome AS sala_nome,
      p.nome AS professor_nome,
      p.numero_grupo AS professor_grupo,
      p.disciplina AS professor_disciplina
    FROM vigilancias v
    JOIN exame_salas es ON es.id = v.exame_sala_id
    JOIN exames e ON e.id = es.exame_id
    JOIN salas s ON s.id = es.sala_id
    JOIN professores p ON p.id = v.professor_id
    ${filtroData}
    ORDER BY e.data, e.hora_inicio, e.codigo, s.nome, v.tipo, p.nome
  `, parametrosData);

  const vigilancias = result.rows;
  const vigilanciasFiltradas = professorId === null
    ? vigilancias
    : vigilancias.filter(vigilancia => Number(vigilancia.professor_id) === professorId);

  res.json({
    data: periodo === 'dia' ? data : null,
    periodo,
    vigilantes: vigilanciasFiltradas.filter(v => v.tipo !== 'suplente'),
    suplentes: vigilanciasFiltradas.filter(v => v.tipo === 'suplente'),
    estatisticas: {
      exames: new Set(vigilanciasFiltradas.map(v => v.exame_codigo)).size,
      salas: new Set(vigilanciasFiltradas.map(v => `${v.exame_codigo}:${v.sala_nome}`)).size,
      total: vigilanciasFiltradas.length,
      docentes: new Set(vigilanciasFiltradas.map(v => v.professor_id)).size,
      media_por_docente: new Set(vigilanciasFiltradas.map(v => v.professor_id)).size
        ? Number((vigilanciasFiltradas.length / new Set(vigilanciasFiltradas.map(v => v.professor_id)).size).toFixed(2))
        : 0
    },
    por_docente: Object.values(vigilanciasFiltradas.reduce((totais, vigilancia) => {
      const existente = totais[vigilancia.professor_id] || {
        professor_id: vigilancia.professor_id,
        professor_nome: vigilancia.professor_nome,
        professor_grupo: vigilancia.professor_grupo,
        professor_disciplina: vigilancia.professor_disciplina,
        vigilancias: 0,
        como_vigilante: 0,
        como_suplente: 0
      };
      existente.vigilancias++;
      if (vigilancia.tipo === 'suplente') existente.como_suplente++;
      else existente.como_vigilante++;
      totais[vigilancia.professor_id] = existente;
      return totais;
    }, {})).sort((a, b) => b.vigilancias - a.vigilancias || a.professor_nome.localeCompare(b.professor_nome))
  });
});

app.get('/api/configuracoes/email', async (req, res) => {
  try {
    const config = await obterConfiguracaoEmail();
    res.json({ host: config.host, port: config.port, secure: config.secure, user: config.user, from: config.from, hasPassword: config.hasPassword, enabled: config.enabled });
  } catch (erro) {
    res.status(503).json({ erro: erro.message });
  }
});

app.put('/api/configuracoes/email', async (req, res) => {
  const { host, port, secure, user, from, password } = req.body || {};
  const hostLimpo = String(host || '').trim();
  const userLimpo = String(user || '').trim();
  const fromLimpo = String(from || '').trim();
  const porta = Number(port);
  if (!hostLimpo || !userLimpo || !fromLimpo || !Number.isInteger(porta) || porta < 1 || porta > 65535 || typeof secure !== 'boolean') {
    return res.status(400).json({ erro: 'Preencha servidor, porta, utilizador, remetente e segurança da ligação.' });
  }
  if (password !== undefined && typeof password !== 'string') {
    return res.status(400).json({ erro: 'A palavra-passe deve ser texto.' });
  }

  try {
    const atualResult = await db.execute("SELECT setting_value FROM app_settings WHERE setting_key = 'smtp'");
    const legadoResult = await db.execute("SELECT setting_value FROM app_settings WHERE setting_key = 'resend'");
    const atual = atualResult.rows[0]?.setting_value
      ? JSON.parse(atualResult.rows[0].setting_value)
      : legadoResult?.rows[0]?.setting_value ? JSON.parse(legadoResult.rows[0].setting_value) : {};
    const estadoAtivo = legadoResult.rows[0]?.setting_value
      ? JSON.parse(legadoResult.rows[0].setting_value).enabled !== false
      : atual.enabled !== false;
    const novaPalavraPasse = String(password || '').trim();
    let passwordCifrada = atual.password || '';
    if (novaPalavraPasse) passwordCifrada = cifrarSegredoEmail(novaPalavraPasse);
    if (!passwordCifrada && !process.env.SMTP_PASS) {
      return res.status(400).json({ erro: 'Introduza a palavra-passe SMTP para guardar a configuração.' });
    }
    const valor = JSON.stringify({ host: hostLimpo, port: porta, secure, user: userLimpo, from: fromLimpo, password: passwordCifrada, enabled: estadoAtivo });
    await db.execute({
      sql: `INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES ('smtp', ?, CURRENT_TIMESTAMP)
        ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = CURRENT_TIMESTAMP`,
      args: [valor]
    });
    res.json({ sucesso: true, host: hostLimpo, port: porta, secure, user: userLimpo, from: fromLimpo, hasPassword: Boolean(passwordCifrada || process.env.SMTP_PASS), enabled: estadoAtivo });
  } catch (erro) {
    res.status(503).json({ erro: erro.message });
  }
});

app.patch('/api/configuracoes/email/estado', async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') {
    return res.status(400).json({ erro: 'Indique se o envio deve ficar ativo ou desativado.' });
  }
  try {
    const atualResult = await db.execute("SELECT setting_value FROM app_settings WHERE setting_key = 'smtp'");
    const legadoResult = await db.execute("SELECT setting_value FROM app_settings WHERE setting_key = 'resend'");
    const atual = atualResult.rows[0]?.setting_value
      ? JSON.parse(atualResult.rows[0].setting_value)
      : legadoResult?.rows[0]?.setting_value ? JSON.parse(legadoResult.rows[0].setting_value) : {};
    const valor = JSON.stringify({
      host: atual.host || process.env.SMTP_HOST || '',
      port: atual.port || Number(process.env.SMTP_PORT || 587),
      secure: atual.secure !== undefined ? Boolean(atual.secure) : String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
      user: atual.user || process.env.SMTP_USER || '',
      from: atual.from || process.env.SMTP_FROM || process.env.SMTP_USER || '',
      password: atual.password || '',
      enabled: req.body.enabled
    });
    await db.execute({
      sql: `INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES ('smtp', ?, CURRENT_TIMESTAMP)
        ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = CURRENT_TIMESTAMP`,
      args: [valor]
    });
    if (legadoResult.rows[0]?.setting_value) {
      const legado = JSON.parse(legadoResult.rows[0].setting_value);
      legado.enabled = req.body.enabled;
      await db.execute({
        sql: `UPDATE app_settings SET setting_value = ?, updated_at = CURRENT_TIMESTAMP WHERE setting_key = 'resend'`,
        args: [JSON.stringify(legado)]
      });
    }
    res.json({ enabled: req.body.enabled });
  } catch (erro) {
    res.status(503).json({ erro: erro.message });
  }
});

app.post('/api/configuracoes/email/testar', async (req, res) => {
  let transporter;
  try {
    const config = await obterConfiguracaoEmail();
    if (!config.host || !config.user || !config.from || !config.password) {
      return res.status(400).json({ erro: 'Guarde a configuração SMTP completa antes de testar.' });
    }
    if (!config.enabled) {
      return res.status(409).json({ erro: 'O envio de emails está desativado. Ative-o antes de testar a ligação.' });
    }
    transporter = nodemailer.createTransport({
      host: config.host, port: config.port, secure: config.secure,
      auth: { user: config.user, pass: config.password },
      connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 20000
    });
    await transporter.verify();
    res.json({ sucesso: true, mensagem: 'Ligação SMTP estabelecida com sucesso.' });
  } catch (erro) {
    res.status(400).json({ erro: `Não foi possível estabelecer a ligação SMTP: ${erro.message}` });
  } finally {
    if (transporter) transporter.close();
  }
});
app.post('/api/listagens-vigilancias/enviar-email', async (req, res) => {
  const { periodo: periodoRecebido, data, dataInicio, dataFim, professorId } = req.body || {};
  const periodo = ['dia', 'todos', 'intervalo'].includes(periodoRecebido) ? periodoRecebido : 'dia';
  const formatoDataValido = valor => typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor);
  if ((periodo === 'dia' && !formatoDataValido(data)) ||
      (periodo === 'intervalo' && (!formatoDataValido(dataInicio) || !formatoDataValido(dataFim) || dataInicio > dataFim))) {
    return res.status(400).json({ erro: 'Indique um dia ou intervalo de datas válido para o envio.' });
  }

  let smtpConfig;
  try {
    smtpConfig = await obterConfiguracaoEmail();
  } catch (erro) {
    return res.status(503).json({ erro: erro.message });
  }
  if (!smtpConfig.host || !smtpConfig.from || !smtpConfig.user || !smtpConfig.password) {
    return res.status(503).json({ erro: 'Configure o servidor SMTP na área Configurações de email.' });
  }
  if (!smtpConfig.enabled) {
    return res.status(409).json({ erro: 'O envio de emails está desativado. Ative-o nas Configurações de email.' });
  }
  const filtroData = periodo === 'dia' ? 'AND e.data = ?' : periodo === 'intervalo' ? 'AND e.data BETWEEN ? AND ?' : '';
  const parametros = periodo === 'dia' ? [data] : periodo === 'intervalo' ? [dataInicio, dataFim] : [];
  const idProfessor = Number(professorId);
  const filtrarProfessor = Number.isInteger(idProfessor) && idProfessor > 0;
  if (professorId !== undefined && professorId !== null && professorId !== '' && !filtrarProfessor) {
    return res.status(400).json({ erro: 'O identificador do docente não é válido.' });
  }
  let filtroProfessorSql = '';
  if (filtrarProfessor) {
    filtroProfessorSql = 'AND p.id = ?';
    parametros.push(idProfessor);
  }

  const resultado = await db.execute(`
    SELECT v.professor_id, v.tipo, e.data, e.codigo AS exame_codigo,
      e.disciplina AS exame_disciplina, e.hora_inicio, e.hora_fim,
      s.nome AS sala_nome, p.nome AS professor_nome, p.email AS professor_email
    FROM vigilancias v
    JOIN exame_salas es ON es.id = v.exame_sala_id
    JOIN exames e ON e.id = es.exame_id
    JOIN salas s ON s.id = es.sala_id
    JOIN professores p ON p.id = v.professor_id
    WHERE 1 = 1 ${filtroData} ${filtroProfessorSql || ''}
    ORDER BY p.nome, e.data, e.hora_inicio, e.codigo, s.nome, v.tipo
  `, parametros);

  const porProfessor = new Map();
  resultado.rows.forEach(vigilancia => {
    if (!porProfessor.has(vigilancia.professor_id)) porProfessor.set(vigilancia.professor_id, { professor: vigilancia.professor_nome, email: String(vigilancia.professor_email || '').trim(), vigilancias: [] });
    porProfessor.get(vigilancia.professor_id).vigilancias.push(vigilancia);
  });
  const professores = [...porProfessor.values()];
  const comEmail = professores.filter(professor => professor.email);
  if (!comEmail.length) {
    return res.status(400).json({ erro: professores.length ? 'Nenhum docente com serviço neste período tem email registado.' : 'Não existem vigilâncias atribuídas neste período.' });
  }

  const escapar = valor => String(valor ?? '').replace(/[&<>"']/g, caracter => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[caracter]);
  const dataPt = valor => valor ? valor.split('-').reverse().join('/') : '';
  const periodoLabel = periodo === 'dia' ? dataPt(data) : periodo === 'intervalo' ? `${dataPt(dataInicio)} a ${dataPt(dataFim)}` : 'todos os dias';
  const transporter = nodemailer.createTransport({
    host: smtpConfig.host,
    port: smtpConfig.port,
    secure: smtpConfig.secure,
    auth: { user: smtpConfig.user, pass: smtpConfig.password },
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 20000
  });
  const enviados = [];
  const falhas = [];

  for (const professor of comEmail) {
    const linhas = professor.vigilancias.map(v => {
      const funcao = v.tipo === 'suplente' ? 'Suplente' : 'Vigilante';
      const horario = v.hora_fim ? `${v.hora_inicio}–${v.hora_fim}` : v.hora_inicio;
      return `<tr><td>${dataPt(v.data)}</td><td>${escapar(v.exame_codigo)} — ${escapar(v.exame_disciplina)}</td><td>${escapar(horario)}</td><td>${escapar(v.sala_nome)}</td><td>${funcao}</td></tr>`;
    }).join('');
    const texto = professor.vigilancias.map(v => `${dataPt(v.data)} | ${v.exame_codigo} — ${v.exame_disciplina} | ${v.hora_inicio}${v.hora_fim ? `–${v.hora_fim}` : ''} | Sala ${v.sala_nome} | ${v.tipo === 'suplente' ? 'Suplente' : 'Vigilante'}`).join('\n');
    try {
      await transporter.sendMail({
        from: smtpConfig.from,
        to: professor.email,
        subject: `Serviço de vigilâncias — ${periodoLabel}`,
        text: `Olá ${professor.professor},\n\nSegue o serviço de vigilâncias que lhe foi atribuído (${periodoLabel}):\n\n${texto}\n\nCom os melhores cumprimentos,\nEscola Secundária D. João II`,
        html: `<div style="font-family:Arial,sans-serif;color:#1f2937;max-width:900px;margin:auto"><h2>Serviço de vigilâncias</h2><p>Olá ${escapar(professor.professor)},</p><p>Segue o serviço de vigilâncias que lhe foi atribuído: <strong>${escapar(periodoLabel)}</strong>.</p><table style="border-collapse:collapse;width:100%"><thead><tr>${['Data', 'Exame', 'Horário', 'Sala', 'Função'].map(t => `<th style="padding:8px;border:1px solid #cfd8e3;background:#f3f5f9;text-align:left">${t}</th>`).join('')}</tr></thead><tbody>${linhas}</tbody></table><p>Com os melhores cumprimentos,<br>Escola Secundária D. João II</p></div>`
      });
      enviados.push(professor.professor);
    } catch (erro) {
      console.error(`Falha no envio do serviço para ${professor.professor}:`, erro.message);
      falhas.push(professor.professor);
    }
  }
  transporter.close();
  res.json({ enviados: enviados.length, semEmail: professores.length - comEmail.length, falhas: falhas.length, destinatarios: enviados, destinatariosComFalha: falhas });
});

async function validarRegraEE(exame, exameSalaId, professor, tipo, vigilanciaExcluidaId = null) {
  if (!exame.ee || !['vigilante_1', 'vigilante_2'].includes(tipo)) return null;

  const result = await db.execute(`
    SELECT v.tipo, p.numero_grupo
    FROM vigilancias v
    JOIN professores p ON p.id = v.professor_id
    WHERE v.exame_sala_id = ?
      AND v.tipo IN ('vigilante_1', 'vigilante_2')
      AND (? IS NULL OR v.id != ?)
  `, [exameSalaId, vigilanciaExcluidaId, vigilanciaExcluidaId]);

  const vigilantes = result.rows;
  vigilantes.push({ tipo, numero_grupo: professor.numero_grupo });
  const funcoesPreenchidas = new Set(vigilantes.map(v => v.tipo));
  const temGrupo910 = vigilantes.some(v => Number(v.numero_grupo) === 910);

  if (funcoesPreenchidas.size === 2 && !temGrupo910) {
    return 'Num exame com EE, um dos vigilantes de cada sala tem de pertencer ao grupo 910.';
  }

  // Professores do grupo 910 nunca podem ficar juntos numa mesma sala
  const professores910 = vigilantes.filter(v => Number(v.numero_grupo) === 910);
  if (professores910.length > 1) {
    return 'Não podem existir dois professores do grupo 910 na mesma sala.';
  }

  return null;
}

// Atribuir vigilância manualmente
app.post('/api/exames/:exameId/vigilancias', async (req, res) => {
  const { exameSalaId, professorId, tipo } = req.body;

  if (!exameSalaId || !professorId || !tipo) {
    return res.status(400).json({ erro: 'Sala, professor e tipo são obrigatórios.' });
  }

  if (!['vigilante_1', 'vigilante_2', 'suplente'].includes(tipo)) {
    return res.status(400).json({ erro: 'O tipo deve ser "vigilante_1", "vigilante_2" ou "suplente".' });
  }

  // Verificar se a sala pertence ao exame
  const exameSalaResult = await db.execute('SELECT * FROM exame_salas WHERE id = ? AND exame_id = ?', [exameSalaId, req.params.exameId]);
  if (exameSalaResult.rows.length === 0) {
    return res.status(404).json({ erro: 'Sala não encontrada para este exame.' });
  }

  // Obter o exame para verificar data e período
  const exameResult = await db.execute('SELECT * FROM exames WHERE id = ?', [req.params.exameId]);
  const exame = exameResult.rows[0];
  if (!exame) {
    return res.status(404).json({ erro: 'Exame não encontrado.' });
  }

  // Verificar se o professor existe
  const professorResult = await db.execute('SELECT * FROM professores WHERE id = ?', [professorId]);
  const professor = professorResult.rows[0];
  if (!professor) {
    return res.status(404).json({ erro: 'Professor não encontrado.' });
  }

  if (professorIndisponivel(professor, exame)) {
    return res.status(400).json({ erro: 'Este professor está marcado como indisponível para este exame.' });
  }

  // Verificar se o professor pertence ao grupo disciplinar do exame
  if (professor.numero_grupo === exame.numero_grupo && professor.numero_grupo !== 910) {
    return res.status(400).json({ erro: 'Professores do mesmo grupo disciplinar do exame não podem ser atribuídos como vigilantes.' });
  }

  // Verificar se o professor já está atribuído a esta sala
  const existeResult = await db.execute(
    'SELECT * FROM vigilancias WHERE exame_sala_id = ? AND professor_id = ?',
    [exameSalaId, professorId]
  );
  if (existeResult.rows.length > 0) {
    return res.status(400).json({ erro: 'Este professor já está atribuído a esta sala.' });
  }

  const funcaoOcupadaResult = await db.execute(
    'SELECT 1 FROM vigilancias WHERE exame_sala_id = ? AND tipo = ?',
    [exameSalaId, tipo]
  );
  if (funcaoOcupadaResult.rows.length > 0) {
    return res.status(400).json({ erro: 'Esta função já está atribuída nesta sala.' });
  }

  const erroEE = await validarRegraEE(exame, exameSalaId, professor, tipo);
  if (erroEE) {
    return res.status(400).json({ erro: erroEE });
  }

  // Um professor não pode estar em períodos opostos no mesmo dia.
  const conflitoResult = await db.execute(`
    SELECT e.codigo, e.disciplina, s.nome AS sala_nome
    FROM vigilancias v
    JOIN exame_salas es ON es.id = v.exame_sala_id
    JOIN exames e ON e.id = es.exame_id
    JOIN salas s ON s.id = es.sala_id
    WHERE v.professor_id = ?
      AND e.data = ?
      AND (
        e.hora_inicio = ?
        OR (e.hora_inicio < '12:00' AND ? >= '12:00')
        OR (e.hora_inicio >= '12:00' AND ? < '12:00')
      )
  `, [professorId, exame.data, exame.hora_inicio, exame.hora_inicio, exame.hora_inicio]);

  const conflito = conflitoResult.rows[0];
  if (conflito) {
    return res.status(400).json({
      erro: `Este professor já está atribuído ao exame ${conflito.codigo} — ${conflito.disciplina}, na sala ${conflito.sala_nome}, no período oposto do mesmo dia.`
    });
  }

  const resultado = await db.execute(
    'INSERT INTO vigilancias (exame_sala_id, professor_id, tipo) VALUES (?, ?, ?)',
    [exameSalaId, professorId, tipo]
  );

  res.json({ sucesso: true, id: resultado.lastInsertRowid });
});

// Editar vigilância manualmente
app.put('/api/vigilancias/:id', async (req, res) => {
  const { exameSalaId, professorId, tipo } = req.body;

  if (!exameSalaId || !professorId || !tipo) {
    return res.status(400).json({ erro: 'Sala, professor e tipo são obrigatórios.' });
  }

  if (!['vigilante_1', 'vigilante_2', 'suplente'].includes(tipo)) {
    return res.status(400).json({ erro: 'O tipo deve ser "vigilante_1", "vigilante_2" ou "suplente".' });
  }

  // Verificar se a vigilância existe
  const vigResult = await db.execute('SELECT * FROM vigilancias WHERE id = ?', [req.params.id]);
  if (vigResult.rows.length === 0) {
    return res.status(404).json({ erro: 'Vigilância não encontrada.' });
  }

  // Verificar se a sala pertence ao exame
  const exameSalaResult = await db.execute('SELECT * FROM exame_salas WHERE id = ?', [exameSalaId]);
  if (exameSalaResult.rows.length === 0) {
    return res.status(404).json({ erro: 'Sala não encontrada.' });
  }

  // Obter o exame para verificar data e período
  const exameSala = exameSalaResult.rows[0];
  const exameResult = await db.execute('SELECT * FROM exames WHERE id = ?', [exameSala.exame_id]);
  const exame = exameResult.rows[0];
  if (!exame) {
    return res.status(404).json({ erro: 'Exame não encontrado.' });
  }

  // Verificar se o professor existe
  const professorResult = await db.execute('SELECT * FROM professores WHERE id = ?', [professorId]);
  const professor = professorResult.rows[0];
  if (!professor) {
    return res.status(404).json({ erro: 'Professor não encontrado.' });
  }

  if (professorIndisponivel(professor, exame)) {
    return res.status(400).json({ erro: 'Este professor está marcado como indisponível para este exame.' });
  }

  // Verificar se o professor pertence ao grupo disciplinar do exame
  if (professor.numero_grupo === exame.numero_grupo && professor.numero_grupo !== 910) {
    return res.status(400).json({ erro: 'Professores do mesmo grupo disciplinar do exame não podem ser atribuídos como vigilantes.' });
  }

  // Verificar se o professor já está atribuído a esta sala (exceto a própria vigilância)
  const existeResult = await db.execute(
    'SELECT * FROM vigilancias WHERE exame_sala_id = ? AND professor_id = ? AND id != ?',
    [exameSalaId, professorId, req.params.id]
  );
  if (existeResult.rows.length > 0) {
    return res.status(400).json({ erro: 'Este professor já está atribuído a esta sala.' });
  }

  const funcaoOcupadaResult = await db.execute(
    'SELECT 1 FROM vigilancias WHERE exame_sala_id = ? AND tipo = ? AND id != ?',
    [exameSalaId, tipo, req.params.id]
  );
  if (funcaoOcupadaResult.rows.length > 0) {
    return res.status(400).json({ erro: 'Esta função já está atribuída nesta sala.' });
  }

  const erroEE = await validarRegraEE(exame, exameSalaId, professor, tipo, req.params.id);
  if (erroEE) {
    return res.status(400).json({ erro: erroEE });
  }

  // Um professor não pode estar em períodos opostos no mesmo dia.
  const conflitoResult = await db.execute(`
    SELECT e.codigo, e.disciplina, s.nome AS sala_nome
    FROM vigilancias v
    JOIN exame_salas es ON es.id = v.exame_sala_id
    JOIN exames e ON e.id = es.exame_id
    JOIN salas s ON s.id = es.sala_id
    WHERE v.professor_id = ?
      AND v.id != ?
      AND e.data = ?
      AND (
        e.hora_inicio = ?
        OR (e.hora_inicio < '12:00' AND ? >= '12:00')
        OR (e.hora_inicio >= '12:00' AND ? < '12:00')
      )
  `, [professorId, req.params.id, exame.data, exame.hora_inicio, exame.hora_inicio, exame.hora_inicio]);

  const conflito = conflitoResult.rows[0];
  if (conflito) {
    return res.status(400).json({
      erro: `Este professor já está atribuído ao exame ${conflito.codigo} — ${conflito.disciplina}, na sala ${conflito.sala_nome}, no período oposto do mesmo dia.`
    });
  }

  const resultado = await db.execute(
    'UPDATE vigilancias SET exame_sala_id = ?, professor_id = ?, tipo = ? WHERE id = ?',
    [exameSalaId, professorId, tipo, req.params.id]
  );

  res.json({ sucesso: true });
});

// Apagar uma vigilância específica
app.delete('/api/vigilancias/:id', async (req, res) => {
  const resultado = await db.execute('DELETE FROM vigilancias WHERE id = ?', [req.params.id]);
  if (resultado.changes === 0) {
    return res.status(404).json({ erro: 'Vigilância não encontrada.' });
  }
  res.json({ sucesso: true });
});

// Apagar todas as vigilâncias de um exame
app.delete('/api/exames/:exameId/vigilancias', async (req, res) => {
  await db.execute(`
    DELETE FROM vigilancias
    WHERE exame_sala_id IN (SELECT id FROM exame_salas WHERE exame_id = ?)
  `, [req.params.exameId]);
  res.json({ sucesso: true });
});

// ==================== ESTATÍSTICAS ====================

app.get('/api/estatisticas', async (req, res) => {
  const result = await db.execute(`
    SELECT
      (SELECT COUNT(*) FROM professores) as professores,
      (SELECT COUNT(*) FROM exames) as exames,
      (SELECT COUNT(*) FROM salas) as salas,
      (SELECT COUNT(*) FROM vigilancias) as vigilancias
  `);
  
  const row = result.rows[0];
  res.json({
    professores: row.professores,
    exames: row.exames,
    salas: row.salas,
    vigilancias: row.vigilancias
  });
});

async function main() {
  await initDatabase();
  dbInitialized = true;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor a correr em http://localhost:${PORT}`);
    console.log('Acessível na rede em http://<IP-da-escola>:' + PORT);
  });
}

// Inicializar base de dados e iniciar servidor
// Iniciar servidor apenas se não está em Vercel (Vercel exporta o app automaticamente)
if (process.env.VERCEL !== '1' && !process.env.NOW_BUILDER) {
  main().catch(erro => {
    console.error('Erro ao iniciar servidor:', erro);
    process.exit(1);
  });
}

// Exportar para Vercel
module.exports = app;
