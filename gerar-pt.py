#!/usr/bin/env python3
"""Gera pt/index.html (https://inovholding.com/pt/) a partir de index.html.

O site tem uma só fonte: index.html, com as duas línguas. A versão /pt/ é a mesma página,
com <html lang="pt"> (o JavaScript arranca em português) e título, descrição e etiquetas
de partilha em português, para o Google e as redes sociais.

Correr depois de QUALQUER alteração ao index.html, antes de publicar:
    python3 gerar-pt.py
"""
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
s = (RAIZ / "index.html").read_text(encoding="utf-8")

TROCAS = [
    ('<html lang="en">', '<html lang="pt">'),
    ('<title>INOV Holding | Angolan holding company in Luanda</title>',
     '<title>INOV Holding | Holding angolana sediada em Luanda</title>'),
    ('<meta name="description" content="Angolan holding company headquartered in Luanda. Five companies across strategic sectors, and an entry point for companies operating in Angola.">',
     '<meta name="description" content="Holding angolana sediada em Luanda. Cinco empresas em sectores estratégicos e uma porta de entrada para empresas que operam em Angola.">'),
    ('<link rel="canonical" href="https://inovholding.com/">',
     '<link rel="canonical" href="https://inovholding.com/pt/">'),
    ('<meta property="og:title" content="INOV Holding | Intelligent Management, Sustainable Growth">',
     '<meta property="og:title" content="INOV Holding | Gestão Inteligente, Crescimento Sustentável">'),
    ('<meta property="og:description" content="An Angolan holding company headquartered in Luanda, with five companies across the strategic sectors of the economy. It is also the way in for international companies operating and building projects in Angola.">',
     '<meta property="og:description" content="Holding angolana sediada em Luanda, com cinco empresas nos sectores estratégicos da economia. É também a porta de entrada para empresas internacionais que operam e desenvolvem projectos em Angola.">'),
    ('<meta property="og:url" content="https://inovholding.com/">',
     '<meta property="og:url" content="https://inovholding.com/pt/">'),
    ('<meta property="og:image:alt" content="INOV Holding | Intelligent Management, Sustainable Growth">',
     '<meta property="og:image:alt" content="INOV Holding | Gestão Inteligente, Crescimento Sustentável">'),
    ('<meta property="og:locale" content="en_GB">\n<meta property="og:locale:alternate" content="pt_AO">',
     '<meta property="og:locale" content="pt_AO">\n<meta property="og:locale:alternate" content="en_GB">'),
    ('<meta name="twitter:description" content="Intelligent Management, Sustainable Growth. An Angolan holding, and the way in for companies building in Angola.">',
     '<meta name="twitter:description" content="Gestão Inteligente, Crescimento Sustentável. Uma holding angolana e a porta de entrada para empresas que constroem em Angola.">'),
]
for antes, depois in TROCAS:
    n = s.count(antes)
    if n != 1:
        raise SystemExit(f"gerar-pt.py: esperava 1 ocorrência, encontrei {n}:\n  {antes[:90]}")
    s = s.replace(antes, depois)

(RAIZ / "pt").mkdir(exist_ok=True)
(RAIZ / "pt" / "index.html").write_text(s, encoding="utf-8")
print("pt/index.html gerado")
