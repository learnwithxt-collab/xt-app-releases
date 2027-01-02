xt-pdf-letters.ttf: Roboto Regular 2.137 (Google, Apache Licence 2.0, in
Roboto-LICENSE.txt), CHANGED by XT on 2 January 2027: cut down to the letters,
accents, dashes, quotes and signs a PDF may need, with its spacing tables and
hinting taken out. The PDFs are written in Helvetica, which every PDF reader
has built in but which only knows western European letters; this font draws the
rest (see newPdf in lib/services/pdfs.dart).

Made with (fontTools, pip install fonttools):
pyftsubset webassets/fonts/Roboto-Regular.ttf --unicodes="U+0020-007E,U+00A0-024F,U+0259,U+02B0-02FF,U+0300-036F,U+0370-03FF,U+0400-052F,U+1E00-1EFF,U+2000-206F,U+20A0-20BF,U+2100-214F,U+2150-218F,U+2200-22FF,U+25A0-25FF" --layout-features='' --drop-tables+=GDEF,GPOS,GSUB,gasp --no-hinting --notdef-outline --output-file=assets/pdf/xt-pdf-letters.ttf
