/* Pré-visualização de PDF (CV) com pdf.js (mesma solução do painel da KAVENTRIX), desenhado em <canvas> dentro da página.
   Funciona também em telemóveis, onde o leitor de PDF do navegador não abre dentro de uma página.
   Uso: inovPdfPreview(contentor, fonte, opcoes) → Promise<{ paginas }>
   fonte: ArrayBuffer/Uint8Array com o PDF, ou um URL do mesmo site. */
(function () {
  var V = '6.5.438';
  var BASE = '/pdfjs/';
  var carregar = null;

  function pdfjs() {
    if (!carregar) {
      carregar = import(BASE + 'pdf.min.js?v=' + V).then(function (m) {
        m.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.min.js?v=' + V;
        return m;
      });
      carregar.catch(function () { carregar = null; });
    }
    return carregar;
  }

  window.inovPdfPreview = function (contentor, fonte, opcoes) {
    opcoes = opcoes || {};
    var max = opcoes.maxPaginas || 10;
    var pedido = (contentor._pdfPedido || 0) + 1;
    contentor._pdfPedido = pedido;
    var actual = function () { return contentor._pdfPedido === pedido; };
    var doc = null;
    var tarefa = null;

    return pdfjs().then(function (lib) {
      var args = {
        standardFontDataUrl: BASE + 'standard_fonts/',
        wasmUrl: BASE + 'wasm/',
        isEvalSupported: false,
        enableXfa: false
      };
      if (typeof fonte === 'string') args.url = fonte; else args.data = fonte;
      tarefa = lib.getDocument(args);
      return tarefa.promise;
    }).then(function (d) {
      doc = d;
      if (!actual()) return { paginas: doc.numPages, cancelado: true };
      contentor.textContent = '';
      var largura = Math.max(contentor.clientWidth, 240);
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var n = Math.min(doc.numPages, max);
      var cadeia = Promise.resolve();
      for (var i = 1; i <= n; i++) {
        (function (num) {
          cadeia = cadeia.then(function () {
            if (!actual()) return;
            return doc.getPage(num).then(function (pag) {
              var base = pag.getViewport({ scale: 1 });
              var vp = pag.getViewport({ scale: (largura * dpr) / base.width });
              var c = document.createElement('canvas');
              c.width = Math.floor(vp.width);
              c.height = Math.floor(vp.height);
              c.className = 'cv-preview__pagina';
              c.setAttribute('role', 'img');
              c.setAttribute('aria-label', (opcoes.rotuloPagina || 'Página ') + num);
              contentor.appendChild(c);
              return pag.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise;
            });
          });
        })(i);
      }
      return cadeia.then(function () { return { paginas: doc.numPages, mostradas: n }; });
    }).finally(function () {
      // O conteúdo já está desenhado; liberta a memória do documento.
      try { if (tarefa) tarefa.destroy(); } catch (e) { /* nada a libertar */ }
    });
  };
})();
