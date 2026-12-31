
    /* ================= PLAYER PRÓPRIO DO PLAYTUBE (HTML5, SEM PLAYER OFICIAL E SEM ANÚNCIOS) =================
       A área do vídeo deixou de usar o iframe oficial do YouTube. O vídeo é extraído por
       APIs públicas não oficiais (Invidious/DASH e, como reserva, Piped) e tocado num
       <video> HTML5 com controles próprios: tocar/pausar, barra de progresso, tempo,
       voltar/avançar 10 s, velocidade e tela cheia. */
    const PTPlayer = (function () {
        const INSTANCIAS_PIPED = ["https://api.piped.private.coffee", "https://pipedapi.ducks.party"];
        /* A instância ChocolateMoo é a que costuma responder com formatos DASH completos.
           As demais entram como reserva caso a principal fique fora do ar. */
        const APIS_DASH = [
            "https://yt.chocolatemoo53.com/api/v1/videos/",
            "https://inv.nadeko.net/api/v1/videos/",
            "https://invidious.nerdvpn.de/api/v1/videos/",
            "https://invidious.tiekoetter.com/api/v1/videos/"
        ];
        const HOSTS_COMP = [
            "yt-comp1.chocolatemoo53.com",
            "yt-comp2.chocolatemoo53.com",
            "yt-comp3.chocolatemoo53.com",
            "yt-comp4.chocolatemoo53.com",
            "yt-comp5.chocolatemoo53.com",
            "yt-comp6.chocolatemoo53.com"
        ];
        const MAX_TENTATIVAS_DASH = 3;
        const VELOCIDADES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        const INTERVALO_OCULTAR = 3000;

        const st = {
            videoObj: null,
            playlistId: null,
            playlist: [],
            indice: -1,
            modo: "detalhes",
            velocidade: 1,
            duracao: 0,
            tokenCarga: 0,
            tokenPlaylist: 0,
            temporizadorOcultar: null,
            temporizadorCarga: null,
            menu: null,
            raiz: null,
            video: null,
            dash: null,
            dashBlob: null,
            hostAtual: null,
            hostsRuins: {},
            tentativasDash: 0,
            recuperando: false,
            desejaTocar: true,
            vigia: null,
            ultimoProgresso: 0,
            ultimoTempo: 0,
            ultimoToque: 0
        };

        function formatarTempo(segundos) {
            if (!isFinite(segundos) || segundos < 0) segundos = 0;
            const total = Math.floor(segundos);
            const s = total % 60;
            const m = Math.floor(total / 60) % 60;
            const h = Math.floor(total / 3600);
            const dois = n => (n < 10 ? "0" + n : "" + n);
            return h > 0 ? h + ":" + dois(m) + ":" + dois(s) : m + ":" + dois(s);
        }

        function mensagemDeErro(motivo) {
            const texto = String(motivo || "");
            if (/bot|rob[oô]|confirme|login|sign in/i.test(texto)) {
                return "O serviço de reprodução foi bloqueado pelo YouTube. Tente novamente mais tarde.";
            }
            if (/indispon|unavailable|remov|private|privado|not found|não encontrad/i.test(texto)) {
                return "Este vídeo não está disponível no YouTube.";
            }
            if (/idade|age|restri/i.test(texto)) {
                return "Este vídeo tem restrição de idade e não pode ser tocado aqui.";
            }
            if (/ao vivo|live|transmiss/i.test(texto)) {
                return "Transmissões ao vivo não são suportadas pelo player próprio.";
            }
            return "Não foi possível carregar este vídeo agora. Verifique a internet e toque em Tentar novamente.";
        }

        /* ---------- Extração não oficial dos streams (instâncias Piped) ---------- */
        async function extrairStreams(videoId) {
            let ultimoErro = "Nenhuma instância respondeu.";
            for (let i = 0; i < INSTANCIAS_PIPED.length; i++) {
                const base = INSTANCIAS_PIPED[i];
                const controle = new AbortController();
                const limite = setTimeout(() => { try { controle.abort(); } catch (e) {} }, 9000);
                try {
                    const resp = await fetch(base + "/streams/" + encodeURIComponent(videoId), { signal: controle.signal, cache: "no-store" });
                    clearTimeout(limite);
                    if (!resp.ok) {
                        /* O Piped devolve o motivo em JSON mesmo com erro HTTP (ex.: bloqueio "não sou um robô") */
                        let detalhe = "";
                        try {
                            const corpo = await resp.text();
                            try { const j = JSON.parse(corpo); detalhe = String(j.error || j.message || ""); }
                            catch (e2) { detalhe = corpo.slice(0, 300); }
                        } catch (e3) {}
                        ultimoErro = detalhe || ("Instância respondeu " + resp.status);
                        continue;
                    }
                    const dados = await resp.json();
                    if (dados && (dados.error || dados.message)) { ultimoErro = String(dados.error || dados.message); continue; }
                    const streams = (dados.videoStreams || []).filter(v => v && v.url && !v.videoOnly && String(v.mimeType || "").indexOf("video/mp4") === 0);
                    if (!streams.length) { ultimoErro = "Nenhum formato de vídeo compatível encontrado."; continue; }
                    /* Algumas instâncias listam espelhos LBRY/Odysee e HLS junto com o 360p do YouTube.
                       Preferimos sempre o vídeo MP4 progressivo do YouTube (o "360p" etc.); o LBRY fica só de reserva. */
                    const doYouTube = streams.filter(v => !/lbry|hls|mpegurl/i.test(String(v.quality || "") + " " + String(v.mimeType || "")));
                    const candidatos = doYouTube.length ? doYouTube : streams;
                    const altura = v => {
                        const h = parseInt(v.height || 0, 10);
                        if (h > 0) return h;
                        const m = String(v.quality || "").match(/(\d{3,4})p/);
                        return m ? parseInt(m[1], 10) : 0;
                    };
                    candidatos.sort((a, b) => altura(b) - altura(a));
                    const melhor = candidatos[0];
                    return {
                        url: melhor.url,
                        qualidade: melhor.quality || (altura(melhor) ? altura(melhor) + "p" : "360p"),
                        duracao: Number(dados.duration) || 0
                    };
                } catch (e) {
                    clearTimeout(limite);
                    ultimoErro = "Falha de conexão com a instância.";
                }
            }
            throw new Error(ultimoErro);
        }

        /* ---------- MPEG-DASH (API/proxy não oficial; URLs mantidas fora dos logs) ---------- */
        function cancelarVigia() {
            if (st.vigia) { clearInterval(st.vigia); st.vigia = null; }
        }
        function limparFonteAtual() {
            cancelarVigia();
            if (st.dash) { const d = st.dash; st.dash = null; try { d.reset(); } catch (e) {} }
            if (st.dashBlob) { try { URL.revokeObjectURL(st.dashBlob); } catch (e) {} st.dashBlob = null; }
            if (st.video) { try { st.video.pause(); st.video.removeAttribute("src"); st.video.load(); } catch (e) {} }
        }
        function urlDaInstancia(url) {
            try {
                const u = new URL(url);
                if (u.protocol !== "https:") return false;
                return /(^|\.)chocolatemoo53\.com$|(^|\.)nadeko\.net$|(^|\.)nerdvpn\.de$|(^|\.)tiekoetter\.com$/i.test(u.hostname);
            } catch (e) { return false; }
        }
        function pausa(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
        async function provarHost(host, urlOriginal) {
            let u;
            try { u = new URL(urlOriginal); u.hostname = host; } catch (e) { return false; }
            const ctl = new AbortController();
            const limite = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 4000);
            try {
                const r = await fetch(u.toString(), {
                    method: "GET",
                    headers: { "Range": "bytes=0-1023" },
                    signal: ctl.signal,
                    cache: "no-store"
                });
                const ct = String(r.headers.get("content-type") || "").toLowerCase();
                const bom = r.status === 206 && /^(video|audio)\//.test(ct);
                try { if (r.body && r.body.cancel) r.body.cancel(); } catch (e) {}
                return bom;
            } catch (e) { return false; }
            finally { clearTimeout(limite); }
        }
        async function escolherHost(formats) {
            const primeiro = formats.find(f => f && f.url);
            if (!primeiro) return null;
            let u;
            try { u = new URL(primeiro.url); } catch (e) { return null; }
            if (!/(^|\.)chocolatemoo53\.com$/i.test(u.hostname)) return u.hostname;
            let candidatos = HOSTS_COMP.filter(h => !st.hostsRuins[h]);
            if (!candidatos.length) { st.hostsRuins = {}; candidatos = HOSTS_COMP.slice(); }
            for (let i = 0; i < candidatos.length; i += 3) {
                const grupo = candidatos.slice(i, i + 3);
                const resultados = await Promise.all(grupo.map(host => provarHost(host, primeiro.url)));
                for (let j = 0; j < grupo.length; j++) {
                    if (resultados[j]) return grupo[j];
                    st.hostsRuins[grupo[j]] = true;
                }
            }
            return null;
        }
        async function obterInfoDASH(videoId) {
            let ultimo = null;
            for (const api of APIS_DASH) {
                const ctl = new AbortController();
                const limite = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 9000);
                try {
                    const r = await fetch(api + encodeURIComponent(videoId) + "?local=true", { signal: ctl.signal, cache: "no-store" });
                    if (!r.ok) throw new Error("API DASH indisponível (" + r.status + ").");
                    const info = await r.json();
                    if (info && (info.error || info.message)) throw new Error(String(info.error || info.message));
                    const formatos = Array.isArray(info && info.adaptiveFormats) ? info.adaptiveFormats : [];
                    if (!formatos.length) throw new Error("Nenhum formato DASH encontrado.");
                    const host = await escolherHost(formatos);
                    if (!host) throw new Error("Nenhum servidor de vídeo respondeu.");
                    return { info, host };
                } catch (e) { ultimo = e; }
                finally { clearTimeout(limite); }
            }
            throw ultimo || new Error("Nenhuma API DASH respondeu.");
        }
        function criarRepresentacao(f, kind) {
            if (!f || !f.url || !urlDaInstancia(f.url) || !f.index || !f.init) throw new Error("Formato DASH inválido.");
            const mime = String(f.type || "").split(";")[0];
            const match = String(f.type || "").match(/codecs="?([^";]+)"?/i);
            let codec = match ? match[1] : "";
            if (codec === "vp9") codec = "vp09.00.31.08";
            if (!mime || !codec || !window.MediaSource || !MediaSource.isTypeSupported(mime + '; codecs="' + codec + '"')) throw new Error("Codec DASH não suportado.");
            const size = String(f.size || "0x0").split("x");
            const attrs = kind === "video" ? ' width="' + Number(size[0]) + '" height="' + Number(size[1]) + '"' + (Number(f.fps) ? ' frameRate="' + Number(f.fps) + '"' : "") : "";
            const esc = x => String(x).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
            return '<AdaptationSet mimeType="' + esc(mime) + '" codecs="' + esc(codec) + '" contentType="' + kind + '" segmentAlignment="true"><Representation id="' + esc(f.itag) + '" bandwidth="' + Math.max(1, Number(f.bitrate) || 1) + '"' + attrs + '><BaseURL>' + esc(f.url) + '</BaseURL><SegmentBase indexRange="' + esc(f.index) + '"><Initialization range="' + esc(f.init) + '"/></SegmentBase></Representation></AdaptationSet>';
        }
        async function carregarDash(videoId, token) {
            if (!window.dashjs || !window.MediaSource) throw new Error("DASH indisponível.");
            const fonte = await obterInfoDASH(videoId);
            if (token !== st.tokenCarga) return false;
            const info = fonte.info;
            const formats = Array.isArray(info && info.adaptiveFormats) ? info.adaptiveFormats : [];
            const host = fonte.host;
            st.hostAtual = host;
            const aplicarHost = f => {
                const copia = Object.assign({}, f);
                if (host && /(^|\.)chocolatemoo53\.com$/i.test(host)) {
                    try { const u = new URL(copia.url); u.hostname = host; copia.url = u.toString(); } catch (e) {}
                }
                return copia;
            };
            const pairs = [
                {video: "134", audio: "140"}, // AVC 360p + AAC: inicia mais rápido
                {video: "135", audio: "140"}, // AVC 480p + AAC
                {video: "243", audio: "251"}, // VP9 360p + Opus
                {video: "136", audio: "140"}, // AVC 720p + AAC
                {video: "247", audio: "251"}, // VP9 720p + Opus
                {video: "133", audio: "140"}, // AVC 240p + AAC
                {video: "160", audio: "139"}  // AVC 144p + HE-AAC, último recurso
            ];
            let last = null;
            for (const pair of pairs) {
                const vf = formats.find(f => String(f.itag) === pair.video);
                const af = formats.find(f => String(f.itag) === pair.audio);
                if (!vf || !af) continue;
                try {
                    if (token !== st.tokenCarga) return false;
                    const duration = Number(info.lengthSeconds || info.duration);
                    if (!(duration > 0)) throw new Error("Duração DASH inválida.");
                    const xml = '<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" type="static" mediaPresentationDuration="PT' + duration + 'S" minBufferTime="PT1.5S"><Period duration="PT' + duration + 'S">' + criarRepresentacao(aplicarHost(vf), "video") + criarRepresentacao(aplicarHost(af), "audio") + '</Period></MPD>';
                    const blob = URL.createObjectURL(new Blob([xml], {type:"application/dash+xml"}));
                    const player = dashjs.MediaPlayer().create();
                    player.updateSettings({
                        streaming: {
                            abr: { autoSwitchBitrate: { audio: false, video: false } },
                            retryAttempts: {
                                MPD: 3,
                                InitializationSegment: 8,
                                IndexSegment: 8,
                                MediaSegment: 8,
                                BitstreamSwitchingSegment: 8,
                                other: 8
                            },
                            retryIntervals: {
                                MPD: 500,
                                InitializationSegment: 700,
                                IndexSegment: 700,
                                MediaSegment: 700,
                                BitstreamSwitchingSegment: 700,
                                other: 700
                            }
                        }
                    });
                    const aoErroDash = () => {
                        if (st.dash !== player) return;
                        // Sem imprimir erros/eventos: algumas bibliotecas incluem URLs assinadas.
                        recuperarDASH("erro do DASH");
                    };
                    player.on(dashjs.MediaPlayer.events.ERROR, aoErroDash);
                    if (dashjs.MediaPlayer.events.PLAYBACK_ERROR) player.on(dashjs.MediaPlayer.events.PLAYBACK_ERROR, aoErroDash);
                    st.dash = player; st.dashBlob = blob;
                    try { player.initialize(st.video, blob, false); }
                    catch (eIni) {
                        if (st.dash === player) st.dash = null;
                        try { URL.revokeObjectURL(blob); } catch (e2) {}
                        if (st.dashBlob === blob) st.dashBlob = null;
                        throw eIni;
                    }
                    st.duracao = duration;
                    return true;
                } catch (e) { last = e; }
            }
            throw last || new Error("Não há pares DASH compatíveis.");
        }

        /* ---------- Playlist (lista de vídeos) ---------- */
        async function buscarPlaylist(playlistId, aoReceberPagina, estaAtual) {
            let proximaPagina = "";
            let primeira = true;
            do {
                if (!estaAtual()) return;
                const params = new URLSearchParams({part: "snippet,contentDetails", maxResults: "50", playlistId, key: YOUTUBE_API_KEY});
                if (proximaPagina) params.set("pageToken", proximaPagina);
                const resp = await fetch("https://www.googleapis.com/youtube/v3/playlistItems?" + params.toString());
                if (!resp.ok) throw new Error("Falha ao carregar a playlist.");
                const dados = await resp.json();
                if (!estaAtual()) return;
                if (!dados || !Array.isArray(dados.items)) throw new Error("Playlist não encontrada ou vazia.");
                const itens = dados.items.map(item => {
                    const s = item.snippet || {};
                    const thumbs = s.thumbnails || {};
                    return {
                        id: (item.contentDetails && item.contentDetails.videoId) || (s.resourceId && s.resourceId.videoId) || "",
                        titulo: s.title || "Vídeo da playlist",
                        thumb: (thumbs.medium && thumbs.medium.url) || (thumbs.default && thumbs.default.url) || "",
                        canalId: s.videoOwnerChannelId || s.channelId || "",
                        canalTitulo: s.videoOwnerChannelTitle || s.channelTitle || ""
                    };
                }).filter(v => /^[A-Za-z0-9_-]{11}$/.test(v.id));
                aoReceberPagina(itens, primeira);
                primeira = false;
                proximaPagina = dados.nextPageToken || "";
            } while (proximaPagina);
        }

        /* ---------- Montagem da área do player ---------- */
        function montarDOM() {
            const area = document.getElementById("playerArea");
            if (st.raiz && area.contains(st.raiz)) return;
            area.innerHTML = `
                <div class="pt-player" id="ptPlayer" tabindex="0">
                    <video id="ptVideo" class="pt-video" playsinline webkit-playsinline preload="auto"></video>
                    <div class="pt-controles" id="ptControles">
                        <div class="pt-topo"><span class="pt-rotulo-playlist" id="ptRotuloPlaylist" style="display:none"></span></div>
                        <button type="button" class="pt-btn-centro" id="ptBtnCentro" aria-label="Tocar ou pausar">&#9654;</button>
                        <div class="pt-barra">
                            <div class="pt-trilha" id="ptTrilha">
                                <div class="pt-buffer" id="ptBuffer"></div>
                                <div class="pt-progresso" id="ptProgresso"></div>
                                <input type="range" class="pt-seek" id="ptSeek" min="0" max="1000" step="1" value="0" aria-label="Progresso do vídeo">
                            </div>
                            <div class="pt-linha">
                                <button type="button" class="pt-btn" id="ptTocar" aria-label="Tocar ou pausar">&#9654;</button>
                                <button type="button" class="pt-btn pt-txt" id="ptVoltar10" aria-label="Voltar 10 segundos">-10s</button>
                                <button type="button" class="pt-btn pt-txt" id="ptAvancar10" aria-label="Avançar 10 segundos">+10s</button>
                                <span class="pt-tempo" id="ptTempo">0:00 / 0:00</span>
                                <span class="pt-espaco"></span>
                                <button type="button" class="pt-btn" id="ptAnterior" style="display:none" aria-label="Vídeo anterior da playlist">&#9198;</button>
                                <button type="button" class="pt-btn" id="ptProximo" style="display:none" aria-label="Próximo vídeo da playlist">&#9197;</button>
                                <button type="button" class="pt-btn pt-txt" id="ptVelocidade" aria-label="Velocidade de reprodução">1x</button>
                                <button type="button" class="pt-btn" id="ptTela" aria-label="Tela cheia">&#x26F6;</button>
                            </div>
                        </div>
                    </div>
                    <div class="pt-menu" id="ptMenu"></div>
                    <div class="pt-carregando" id="ptCarregando"><div class="pt-spinner"></div><span id="ptCarregandoTxt">Carregando vídeo…</span></div>
                    <div class="pt-erro" id="ptErro">
                        <div class="pt-erro-icone">&#9888;</div>
                        <div class="pt-erro-txt" id="ptErroTxt"></div>
                        <button type="button" class="btn" id="ptTentar">Tentar novamente</button>
                    </div>
                </div>`;
            st.raiz = document.getElementById("ptPlayer");
            st.video = document.getElementById("ptVideo");
            ligarEventos();
        }

        function el(id) { return document.getElementById(id); }

        function ligarEventos() {
            const v = st.video;
            el("ptBtnCentro").onclick = alternarTocar;
            el("ptTocar").onclick = alternarTocar;
            el("ptVoltar10").onclick = () => pular(-10);
            el("ptAvancar10").onclick = () => pular(10);
            el("ptVelocidade").onclick = (e) => { e.stopPropagation(); abrirMenuVelocidade(); };
            el("ptTela").onclick = (e) => { e.stopPropagation(); alternarTelaCheia(); };
            el("ptTentar").onclick = () => { if (st.videoObj) iniciarVideo(st.videoObj); else if (st.playlistId) abrirPlaylist(st.playlistId); };
            el("ptAnterior").onclick = (e) => { e.stopPropagation(); irParaPlaylist(-1); };
            el("ptProximo").onclick = (e) => { e.stopPropagation(); irParaPlaylist(1); };
            el("ptTrilha").onclick = (e) => e.stopPropagation();
            el("ptSeek").addEventListener("input", aoArrastarBarra);
            el("ptSeek").addEventListener("change", aoSoltarBarra);
            el("ptPlayer").addEventListener("click", (e) => {
                // Browsers dispatchem click sintético após touch; não deve desfazer a
                // exibição nem duplicar o toggle do toque. Um click mouse continua toggle.
                if (Date.now() - st.ultimoToque < 800) return;
                if (e.target === st.raiz || e.target === st.video || e.target.id === "ptControles" || e.target.id === "ptTopo") alternarControles();
            });
            st.raiz.addEventListener("mousemove", mostrarControles);
            st.raiz.addEventListener("touchstart", () => {
                st.ultimoToque = Date.now();
                mostrarControles(true);
            }, { passive: true });
            v.addEventListener("play", () => {
                st.ultimoProgresso = v.currentTime || 0;
                st.ultimoTempo = Date.now();
                atualizarBotaoTocar(); agendarOcultar();
            });
            v.addEventListener("pause", () => {
                st.ultimoProgresso = v.currentTime || 0;
                st.ultimoTempo = Date.now();
                atualizarBotaoTocar(); mostrarControles(true);
            });
            v.addEventListener("ended", () => {
                atualizarBotaoTocar();
                mostrarControles(true);
                if (st.playlistId && st.indice >= 0 && st.indice < st.playlist.length - 1) irParaPlaylist(1);
            });
            v.addEventListener("timeupdate", atualizarProgresso);
            v.addEventListener("durationchange", () => { st.duracao = isFinite(v.duration) ? v.duration : st.duracao; atualizarTempo(); });
            v.addEventListener("loadedmetadata", () => { st.duracao = isFinite(v.duration) ? v.duration : st.duracao; atualizarTempo(); });
            v.addEventListener("progress", atualizarBuffer);
            v.addEventListener("waiting", () => mostrarCarregando("Carregando…"));
            v.addEventListener("canplay", () => { cancelarLimiteCarga(); esconderCarregando(); });
            v.addEventListener("playing", () => {
                cancelarLimiteCarga(); esconderCarregando();
                st.ultimoProgresso = v.currentTime || 0; st.ultimoTempo = Date.now();
                atualizarBotaoTocar(); agendarOcultar();
            });
            v.addEventListener("error", () => {
                cancelarLimiteCarga();
                esconderCarregando();
                if (st.tokenCarga < 0 || st.recuperando) return;
                if (!v.currentSrc && !v.src) return;
                if (st.dash && st.videoObj) { recuperarDASH("erro de mídia"); return; }
                mostrarErro("O player não conseguiu tocar este formato de vídeo. Toque em Tentar novamente.");
            });
            document.addEventListener("fullscreenchange", () => {
                const emTela = document.fullscreenElement === st.raiz;
                el("ptTela").innerHTML = emTela ? "&#x2715;" : "&#x26F6;";
            });
        }

        function alternarTocar() {
            const v = st.video;
            if (!v) return;
            if (v.paused || v.ended) {
                st.desejaTocar = true;
                if (v.ended) { try { v.currentTime = 0; } catch (e) {} }
                const p = v.play();
                if (p && p.catch) p.catch(() => { atualizarBotaoTocar(); mostrarControles(true); });
            } else {
                st.desejaTocar = false;
                v.pause();
            }
            mostrarControles(true);
        }

        function pular(segundos) {
            const v = st.video;
            if (!v) return;
            const limite = isFinite(v.duration) ? v.duration : 0;
            let alvo = (v.currentTime || 0) + segundos;
            if (alvo < 0) alvo = 0;
            if (limite && alvo > limite - 0.2) alvo = Math.max(0, limite - 0.2);
            try { v.currentTime = alvo; } catch (e) {}
            mostrarControles(true);
        }

        function atualizarBotaoTocar() {
            const v = st.video;
            if (!v) return;
            const pausado = v.paused || v.ended;
            const simbolo = v.ended ? "&#8635;" : (pausado ? "&#9654;" : "&#10074;&#10074;");
            el("ptBtnCentro").innerHTML = simbolo;
            el("ptTocar").innerHTML = v.ended ? "&#8635;" : (pausado ? "&#9654;" : "&#10074;&#10074;");
            el("ptBtnCentro").setAttribute("aria-label", pausado ? "Tocar" : "Pausar");
            el("ptTocar").setAttribute("aria-label", pausado ? "Tocar" : "Pausar");
            st.raiz.classList.toggle("pt-oculto", !pausado ? st.raiz.classList.contains("pt-oculto") : false);
        }

        function atualizarTempo() {
            const v = st.video;
            if (!v) return;
            const atual = v.currentTime || 0;
            const total = isFinite(v.duration) && v.duration > 0 ? v.duration : (st.duracao || 0);
            el("ptTempo").innerText = formatarTempo(atual) + " / " + formatarTempo(total);
        }

        function atualizarProgresso() {
            const v = st.video;
            if (!v) return;
            const total = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
            const atual = v.currentTime || 0;
            const pct = total > 0 ? Math.min(100, (atual / total) * 100) : 0;
            el("ptProgresso").style.width = pct + "%";
            const barra = el("ptSeek");
            if (document.activeElement !== barra && !barra.dataset.arrastando) barra.value = String(Math.round(pct * 10));
            atualizarTempo();
        }

        function atualizarBuffer() {
            const v = st.video;
            if (!v || !v.buffered || !v.buffered.length) return;
            const total = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
            if (!total) return;
            const fim = v.buffered.end(v.buffered.length - 1);
            el("ptBuffer").style.width = Math.min(100, (fim / total) * 100) + "%";
        }

        function aoArrastarBarra() {
            const barra = el("ptSeek");
            barra.dataset.arrastando = "1";
            const v = st.video;
            const total = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
            const pct = Number(barra.value) / 10;
            el("ptProgresso").style.width = pct + "%";
            el("ptTempo").innerText = formatarTempo(total * pct / 100) + " / " + formatarTempo(total);
            agendarOcultar();
        }

        function aoSoltarBarra() {
            const barra = el("ptSeek");
            delete barra.dataset.arrastando;
            const v = st.video;
            const total = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
            if (total > 0) {
                try { v.currentTime = total * (Number(barra.value) / 1000); } catch (e) {}
            }
        }

        function mostrarControles(forcar) {
            if (!st.raiz) return;
            st.raiz.classList.remove("pt-oculto");
            if (forcar || (st.video && !st.video.paused)) agendarOcultar();
        }

        function agendarOcultar() {
            if (st.temporizadorOcultar) clearTimeout(st.temporizadorOcultar);
            st.temporizadorOcultar = setTimeout(() => {
                const v = st.video;
                if (!v || v.paused || v.ended) return;
                if (st.menu && st.menu.classList.contains("aberto")) return;
                st.raiz.classList.add("pt-oculto");
            }, INTERVALO_OCULTAR);
        }

        function alternarControles() {
            if (!st.raiz) return;
            if (st.menu && st.menu.classList.contains("aberto")) { fecharMenu(); return; }
            if (st.raiz.classList.contains("pt-oculto")) { mostrarControles(true); }
            else if (st.video && !st.video.paused) {
                st.raiz.classList.add("pt-oculto");
                if (st.temporizadorOcultar) { clearTimeout(st.temporizadorOcultar); st.temporizadorOcultar = null; }
            }
        }

        /* ---------- Menus (velocidade) ---------- */
        function fecharMenu() {
            if (!st.menu) return;
            st.menu.classList.remove("aberto");
            st.menu.innerHTML = "";
            st.menu = null;
            mostrarControles(true);
        }

        function abrirMenuVelocidade() {
            if (st.menu) { fecharMenu(); return; }
            const menu = el("ptMenu");
            st.menu = menu;
            let html = `<div class="pt-menu-titulo">Velocidade</div>`;
            VELOCIDADES.forEach(vel => {
                const rotulo = vel === 1 ? "1x (normal)" : vel + "x";
                html += `<button type="button" class="pt-menu-item${vel === st.velocidade ? " selecionado" : ""}" data-vel="${vel}">${rotulo}</button>`;
            });
            menu.innerHTML = html;
            menu.classList.add("aberto");
            menu.querySelectorAll(".pt-menu-item").forEach(btn => {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    definirVelocidade(Number(btn.getAttribute("data-vel")));
                    fecharMenu();
                };
            });
            mostrarControles(true);
        }

        function definirVelocidade(vel) {
            if (!isFinite(vel) || vel <= 0) vel = 1;
            st.velocidade = vel;
            if (st.video) { try { st.video.playbackRate = vel; } catch (e) {} }
            el("ptVelocidade").innerText = vel === 1 ? "1x" : vel + "x";
            el("ptVelocidade").classList.toggle("pt-ativo", vel !== 1);
        }

        function alternarTelaCheia() {
            const raiz = st.raiz;
            const v = st.video;
            if (!raiz) return;
            if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
            if (raiz.requestFullscreen) {
                raiz.requestFullscreen().catch(() => { if (v && v.webkitEnterFullscreen) v.webkitEnterFullscreen(); });
            } else if (v && v.webkitEnterFullscreen) {
                v.webkitEnterFullscreen();
            }
            mostrarControles(true);
        }

        /* ---------- Estados visuais ---------- */
        function mostrarCarregando(texto) {
            el("ptCarregandoTxt").innerText = texto || "Carregando vídeo…";
            el("ptCarregando").classList.add("visivel");
            el("ptErro").classList.remove("visivel");
        }
        function esconderCarregando() { el("ptCarregando").classList.remove("visivel"); }
        function cancelarLimiteCarga() {
            if (st.temporizadorCarga) { clearTimeout(st.temporizadorCarga); st.temporizadorCarga = null; }
        }
        function mostrarErro(texto) {
            cancelarLimiteCarga();
            esconderCarregando();
            el("ptErroTxt").innerText = texto;
            el("ptErro").classList.add("visivel");
            if (st.raiz) st.raiz.classList.remove("pt-oculto");
        }
        function esconderErro() { el("ptErro").classList.remove("visivel"); }

        function atualizarRotuloPlaylist() {
            const rotulo = el("ptRotuloPlaylist");
            if (!rotulo) return;
            const temPlaylist = st.playlistId && st.playlist.length > 0;
            el("ptAnterior").style.display = temPlaylist ? "inline-block" : "none";
            el("ptProximo").style.display = temPlaylist ? "inline-block" : "none";
            if (temPlaylist) {
                const pos = st.indice >= 0 ? "Vídeo " + (st.indice + 1) + " de " + st.playlist.length : "Playlist";
                rotulo.innerText = "Playlist • " + pos;
                rotulo.style.display = "inline-block";
            } else {
                rotulo.style.display = "none";
            }
            if (temPlaylist) {
                el("ptAnterior").style.opacity = st.indice <= 0 ? "0.35" : "1";
                el("ptProximo").style.opacity = st.indice >= st.playlist.length - 1 ? "0.35" : "1";
            }
        }

        /* ---------- Reprodução ---------- */
        function aplicarTempoAoPronto(tempo) {
            if (!(tempo > 0) || !st.video) return;
            const aplicar = () => {
                try {
                    const d = isFinite(st.video.duration) ? st.video.duration : 0;
                    if (!d || tempo < d - 0.5) st.video.currentTime = tempo;
                } catch (e) {}
            };
            if (st.video.readyState >= 1) aplicar();
            else st.video.addEventListener("loadedmetadata", aplicar, { once: true });
        }

        function iniciarVigia(token) {
            cancelarVigia();
            st.vigia = setInterval(() => {
                if (token !== st.tokenCarga || !st.dash || st.recuperando) return;
                const v = st.video;
                if (!v) return;
                if (v.paused || v.ended) { st.ultimoProgresso = v.currentTime || 0; st.ultimoTempo = Date.now(); return; }
                const t = v.currentTime || 0;
                if (Math.abs(t - st.ultimoProgresso) > 0.15) {
                    st.ultimoProgresso = t; st.ultimoTempo = Date.now(); return;
                }
                if (Date.now() - st.ultimoTempo > 12000 && v.readyState < 3) recuperarDASH("vídeo travou");
            }, 2000);
        }

        async function iniciarDASH(videoId, token, tentativa, tempo) {
            if (token !== st.tokenCarga) return false;
            st.tentativasDash = tentativa;
            try {
                await carregarDash(videoId, token);
            } catch (e) {
                if (token !== st.tokenCarga) return false;
                if (tentativa + 1 < MAX_TENTATIVAS_DASH) {
                    if (st.hostAtual) st.hostsRuins[st.hostAtual] = true;
                    await pausa(600);
                    return iniciarDASH(videoId, token, tentativa + 1, tempo);
                }
                throw e;
            }
            if (token !== st.tokenCarga) return false;
            st.recuperando = false;
            const v = st.video;
            aplicarTempoAoPronto(tempo);
            st.temporizadorCarga = setTimeout(() => {
                if (token === st.tokenCarga && st.dash && (st.video.readyState < 2 || !st.video.videoWidth)) recuperarDASH("demorou para iniciar");
            }, 25000);
            v.playbackRate = st.velocidade; atualizarTempo(); atualizarBotaoTocar();
            if (st.desejaTocar) {
                const p = v.play(); if (p && p.catch) p.catch(() => { atualizarBotaoTocar(); mostrarControles(true); });
            }
            iniciarVigia(token);
            return true;
        }

        async function iniciarFallback(videoObj, token, tempo) {
            if (token !== st.tokenCarga) return;
            limparFonteAtual();
            const info = await extrairStreams(videoObj.id);
            if (token !== st.tokenCarga) return;
            st.duracao = info.duracao || 0;
            el("ptCarregandoTxt").innerText = "Carregando vídeo…";
            st.video.src = info.url;
            aplicarTempoAoPronto(tempo);
            st.temporizadorCarga = setTimeout(() => {
                if (token === st.tokenCarga && (st.video.readyState < 2 || !st.video.videoWidth)) mostrarErro("O vídeo demorou demais para carregar. Verifique a internet e toque em Tentar novamente.");
            }, 25000);
            st.video.playbackRate = st.velocidade; atualizarTempo(); atualizarBotaoTocar();
            if (st.desejaTocar) {
                const p = st.video.play(); if (p && p.catch) p.catch(() => { atualizarBotaoTocar(); mostrarControles(true); });
            }
        }

        function recuperarDASH(motivo) {
            if (st.recuperando || !st.dash || !st.videoObj) return;
            const token = st.tokenCarga;
            const tempo = st.video && isFinite(st.video.currentTime) ? st.video.currentTime : 0;
            if (st.hostAtual) st.hostsRuins[st.hostAtual] = true;
            const proxima = st.tentativasDash + 1;
            st.recuperando = true;
            cancelarLimiteCarga();
            limparFonteAtual();
            if (proxima >= MAX_TENTATIVAS_DASH) {
                mostrarCarregando("Tentando outra fonte…");
                iniciarFallback(st.videoObj, token, tempo).then(() => {
                    if (token === st.tokenCarga) st.recuperando = false;
                }).catch(e => {
                    if (token === st.tokenCarga) { st.recuperando = false; mostrarErro(mensagemDeErro(e && e.message)); }
                });
                return;
            }
            mostrarCarregando("Reconectando o vídeo…");
            pausa(500)
                .then(() => iniciarDASH(st.videoObj.id, token, proxima, tempo))
                .then(() => { if (token === st.tokenCarga) st.recuperando = false; })
                .catch(() => {
                    if (token !== st.tokenCarga) return null;
                    return iniciarFallback(st.videoObj, token, tempo);
                })
                .then(() => { if (token === st.tokenCarga) st.recuperando = false; })
                .catch(e => {
                    if (token === st.tokenCarga) { st.recuperando = false; mostrarErro(mensagemDeErro(e && e.message)); }
                });
        }

        async function iniciarVideo(videoObj) {
            const token = ++st.tokenCarga;
            montarDOM(); fecharMenu(); esconderErro(); mostrarCarregando("Buscando o vídeo…");
            st.duracao = 0; el("ptProgresso").style.width = "0"; el("ptBuffer").style.width = "0"; el("ptSeek").value = "0"; el("ptTempo").innerText = "0:00 / 0:00";
            st.recuperando = false; st.tentativasDash = 0; st.hostsRuins = {}; st.hostAtual = null; st.desejaTocar = true;
            cancelarLimiteCarga(); limparFonteAtual();
            try {
                await iniciarDASH(videoObj.id, token, 0, 0);
            } catch (e) {
                if (token !== st.tokenCarga) return;
                try { await iniciarFallback(videoObj, token, 0); }
                catch (e2) { if (token === st.tokenCarga) mostrarErro(mensagemDeErro(e2 && e2.message)); }
            }
        }

        function irParaPlaylist(delta) {
            if (!st.playlist.length) return;
            const novo = st.indice + delta;
            if (novo < 0 || novo >= st.playlist.length) return;
            if (st.modo === "detalhes" && typeof carregarDetalhesETocar === "function") {
                carregarDetalhesETocar(st.playlist[novo].id, st.playlistId);
            } else {
                tocarItem(novo);
            }
        }

        function tocarItem(indice) {
            if (indice < 0 || indice >= st.playlist.length) return;
            st.indice = indice;
            st.videoObj = st.playlist[indice];
            atualizarRotuloPlaylist();
            iniciarVideo(st.videoObj);
        }

        /* ---------- API pública ---------- */
        function abrir(videoObj, playlistId) {
            const tokenPlaylist = ++st.tokenPlaylist;
            st.modo = "detalhes";
            st.videoObj = videoObj;
            st.playlistId = playlistId || null;
            st.playlist = [];
            st.indice = -1;
            montarDOM();
            atualizarRotuloPlaylist();
            if (playlistId) {
                buscarPlaylist(playlistId, itens => {
                    st.playlist.push(...itens);
                    st.indice = st.playlist.findIndex(v => v.id === videoObj.id);
                    atualizarRotuloPlaylist();
                }, () => st.tokenPlaylist === tokenPlaylist).catch(() => {});
            }
            iniciarVideo(videoObj);
        }

        async function abrirPlaylist(playlistId) {
            const tokenPlaylist = ++st.tokenPlaylist;
            montarDOM();
            const itensPendentes = [];
            try {
                await buscarPlaylist(playlistId, itens => {
                    itensPendentes.push(...itens);
                }, () => st.tokenPlaylist === tokenPlaylist);
                if (st.tokenPlaylist !== tokenPlaylist) return;
                if (!itensPendentes.length) throw new Error("Playlist vazia.");
                ++st.tokenCarga;
                st.modo = "direto"; st.videoObj = null; st.playlistId = playlistId;
                st.playlist = itensPendentes; st.indice = -1;
                cancelarLimiteCarga(); fecharMenu(); esconderErro(); atualizarRotuloPlaylist();
                tocarItem(0);
            } catch (e) {
                if (st.tokenPlaylist === tokenPlaylist) {
                    // Falha de playlist não desmonta nem pausa a reprodução anterior.
                    if (!st.video || st.video.paused) mostrarErro("Não foi possível carregar a playlist. Verifique o link e tente novamente.");
                }
            }
        }

        return { abrir: abrir, abrirPlaylist: abrirPlaylist, estado: st };
    })();
