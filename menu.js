// Menú base de Pa'l Antojo. El enlace y el panel (/admin/) lo usan solo si no pueden leer el menú publicado
// desde el panel (menu.json en Supabase). Para cambiar el menú, usa el panel: no hace falta tocar este archivo.
// Cada categoría: turnos ("dia", "noche" o ambos), icono (mientras no hay foto), foto = fotos/<foto>.jpg o fotoUrl,
// fotoPorProducto (cada producto con su foto), prefijo ("Empanada"/"Hamburguesa": arma el nombre en el pedido).
// Cada producto: price o sizes [[tamaño, precio]], flavors (sabores), extras [{label, price}], agotado.
const MENU_BASE = [
 {"id":"empanadas","cat":"Empanadas","icono":"🥟","foto":"empanadas","fotoUrl":"/fotos/empanada-real.jpg","prefijo":"Empanada","turnos":["dia"], "items": [
  {"id":"e-queso","name":"Queso","desc":"Queso blanco","price":1.6},
  {"id":"e-pollo","name":"Pollo","desc":"Pollo mechado","price":1.6},
  {"id":"e-mechada","name":"Carne mechada","desc":"Falda mechada","price":1.6},
  {"id":"e-pabellon","name":"Pabellón","desc":"Mechada, caraotas, plátano y queso","price":1.6},
  {"id":"e-jamon","name":"Jamón y queso","desc":"Jamón de pierna y queso blanco","price":1.6},
  {"id":"e-molida","name":"Carne molida","desc":"Carne molida guisada","price":1.6},
  {"id":"e-chicharron","name":"Chicharrón","desc":"Chicharrón de cerdo","price":1.6},
  {"id":"e-toc-queso","name":"Tocineta con queso","desc":"Tocineta dorada y queso blanco","price":1.6},
  {"id":"e-toc-pollo","name":"Tocineta con pollo","desc":"Tocineta y pollo mechado","price":1.6},
  {"id":"e-pollo-queso","name":"Pollo con queso","desc":"Pollo mechado y queso blanco","price":1.6},
  {"id":"e-pollo-amarillo","name":"Pollo con queso amarillo","desc":"Pollo mechado y queso amarillo","price":1.6},
  {"id":"e-peluda","name":"Peluda","desc":"Carne mechada y queso amarillo","price":1.6},
  {"id":"e-pernil","name":"Pernil","desc":"Pernil de cerdo desmechado","price":1.6},
  {"id":"e-pizza","name":"Pizza","desc":"Mozzarella, jamón, salsa de tomate y orégano","price":1.6},
  {"id":"e-salchicha","name":"Salchicha","desc":"Salchicha guisada","price":1.6},
  {"id":"e-cazon","name":"Cazón","desc":"Cazón guisado","price":2.6},
  {"id":"e-camaron","name":"Camarón","desc":"Camarón salteado","price":2.6},
  {"id":"e-calamar","name":"Calamar","desc":"Calamar guisado","price":2.6},
  {"id":"e-pulpo","name":"Pulpo","desc":"Pulpo guisado","price":2.6},
  {"id":"e-marinera","name":"Marinera","desc":"Camarón, calamar y pulpo","price":2.6},
  {"id":"e-gigante","name":"Pa'l Antojo","desc":"Asado negro de la casa","price":2.6}
 ]},
 {"id":"pastelitos","cat":"Pastelitos","icono":"🥐","foto":"pastelitos","fotoUrl":"/fotos/pastelitos.jpg","turnos":["dia"],"oculta":true, "items": [
  {"id":"pastelito","name":"Pastelito","flavors":["Mechada","Pizza"],"price":1.1}
 ]},
 {"id":"hamburguesas","cat":"Hamburguesas","icono":"🍔","foto":"hamburguesas","prefijo":"Hamburguesa","fotoPorProducto":true,"turnos":["noche"],"oculta":true, "items": [
  {"id":"h-clasica","name":"Clásica","desc":"175 g de carne, pan de batata, queso y salsa especial","price":5.75},
  {"id":"h-antojo","name":"Pa'l Antojo","desc":"La Clásica con 2 tocinetas y cebolla dorada","price":7.25},
  {"id":"h-doble","name":"Doble","desc":"2 carnes, doble queso y tocineta","price":8.75},
  {"id":"h-pollo","name":"De pollo","desc":"Pechuga a la plancha, queso y salsa","price":5.75},
  {"id":"h-crispy","name":"Crispy","desc":"Pollo crispy empanizado, tocineta, salsa de queso amarillo y salsa especial","price":6.75},
  {"id":"h-mixta","name":"Mixta","desc":"Carne de res, pollo a la plancha, jamón, tocineta, queso amarillo y salsa de queso","price":8.75}
 ]},
 {"id":"papas-fritas","cat":"Papas fritas","icono":"🍟","foto":"papas-fritas","turnos":["noche"],"oculta":true, "items": [
  {"id":"papas","name":"Papas fritas","desc":"200 g","price":1.65},
  {"id":"papas-parm","name":"Papas al ajillo con parmesano","desc":"Ajo, perejil y parmesano","price":2.7},
  {"id":"papas-toc","name":"Papas con queso amarillo y tocineta","desc":"250 g","price":4.25}
 ]},
 {"id":"tequenos","cat":"Tequeños","icono":"🧀","foto":"tequenos","fotoUrl":"/fotos/tequenos.jpg","turnos":["noche"],"oculta":true, "items": [
  {"id":"tequenos","name":"Tequeños de queso (6)","desc":"Con salsa","price":4.25}
 ]},
 {"id":"ensaladas","cat":"Ensaladas","icono":"🥗","foto":"ensaladas","turnos":["noche"],"oculta":true, "items": [
  {"id":"cesar","name":"Ensalada César","desc":"Lechuga romana, crutones, parmesano y aderezo","price":3.75},
  {"id":"cesar-pollo","name":"Ensalada César con pollo","desc":"La César con pollo a la plancha","price":5.25},
  {"id":"cesar-camarones","name":"Ensalada César con camarones","desc":"La César con camarones rebozados","price":6.25}
 ]},
 {"id":"jugos","cat":"Jugos y combinaciones","icono":"🧃","foto":"jugos","fotoUrl":"/fotos/jugos-domo.jpg","fotoPorProducto":true,"turnos":["dia","noche"], "items": [
  {"id":"jugoA","name":"Jugo natural","desc":"Parchita, Patilla, Melón, Piña, Lechosa, Tamarindo, Guayaba, Limonada, Papelón con limón","flavors":["Parchita","Patilla","Melón","Piña","Lechosa","Tamarindo","Guayaba","Limonada","Papelón con limón"],"flavorFotos":{"Parchita":"/fotos/jugos/parchita.jpg","Patilla":"/fotos/jugos/patilla.jpg","Melón":"/fotos/jugos/melon.jpg","Piña":"/fotos/jugos/pina.jpg","Lechosa":"/fotos/jugos/lechosa.jpg","Tamarindo":"/fotos/jugos/tamarindo.jpg","Guayaba":"/fotos/jugos/guayaba.jpg","Limonada":"/fotos/jugos/limonada.jpg","Papelón con limón":"/fotos/jugos/papelon-limon.jpg"},"sizes":[["12 oz",1.06,1000],["16 oz",1.6,1500]]},
  {"id":"jugoB","name":"Jugo especial","desc":"Fresa, Mora, Guanábana, Naranja, Durazno","flavors":["Fresa","Mora","Guanábana","Naranja","Durazno"],"flavorFotos":{"Fresa":"/fotos/jugos/fresa.jpg","Mora":"/fotos/jugos/mora.jpg","Guanábana":"/fotos/jugos/guanabana.jpg","Naranja":"/fotos/jugos/naranja.jpg","Durazno":"/fotos/jugos/durazno.jpg"},"sizes":[["12 oz",1.06,1000],["16 oz",1.6,1500]]},
  {"id":"jugoC","name":"Combinación de la casa","desc":"Mezclas de la casa","flavors":["Tropical Antojo (piña, naranja, parchita)","Tres en uno","Fresa-naranja","Lechosa-naranja","Patilla-limón","Mora-fresa"],"flavorFotos":{"Tropical Antojo (piña, naranja, parchita)":"/fotos/jugos/tropical-antojo.jpg","Tres en uno":"/fotos/jugos/tres-en-uno.jpg","Fresa-naranja":"/fotos/jugos/fresa-naranja.jpg","Lechosa-naranja":"/fotos/jugos/lechosa-naranja.jpg","Patilla-limón":"/fotos/jugos/patilla-limon.jpg","Mora-fresa":"/fotos/jugos/mora-fresa.jpg"},"sizes":[["12 oz",1.06,1000],["16 oz",1.6,1500]]}
 ]},
 {"id":"frapes","cat":"Frapés","icono":"🍧","foto":"frapes","fotoUrl":"/fotos/frapes-domo.jpg","turnos":["dia","noche"], "items": [
  {"id":"frape-fruta","name":"Frapé con leche condensada","desc":"Granizado cremoso con leche condensada","flavors":["Parchita","Fresa","Mora","Guanábana","Piña","Durazno","Lechosa","Limonada"],"sizes":[["12 oz",1.6,1500],["16 oz",2.13,2000]]},
  {"id":"frape-comb","name":"Frapé combinación","desc":"Mezclas cremosas con leche condensada","flavors":["Mora-fresa","Fresa-naranja","Tropical Antojo (piña, naranja, parchita)","Lechosa-naranja"],"sizes":[["12 oz",1.6,1500],["16 oz",2.13,2000]]}
 ]},
 {"id":"bebidas","cat":"Refrescos y bebidas","icono":"🥤","foto":"bebidas","fotoUrl":"/fotos/bebidas.jpg","fotoPorProducto":true,"turnos":["dia","noche"], "items": [
  {"id":"malta-botella","name":"Maltín Polar botella 1/4","desc":"Botella de vidrio 222 ml bien fría","price":1,"fotoUrl":"/fotos/bebidas/malta-botella.jpg"},
  {"id":"malta-250","name":"Malta pequeña lata 250 ml","desc":"Maltín Polar 250 ml bien fría","price":1.3,"fotoUrl":"/fotos/bebidas/malta-250.jpg"},
  {"id":"malta-355","name":"Malta mediana lata 355 ml","desc":"Maltín Polar Sleek 355 ml bien fría","price":1.6,"fotoUrl":"/fotos/bebidas/malta-355.jpg"},
  {"id":"cocacola-lata","name":"Coca-Cola lata 355 ml","desc":"Lata 355 ml bien fría","price":1.6,"fotoUrl":"/fotos/bebidas/cocacola-lata.jpg"},
  {"id":"pepsi-lata","name":"Pepsi lata 355 ml","desc":"Lata 355 ml bien fría","price":1.6,"fotoUrl":"/fotos/bebidas/pepsi-lata.jpg"},
  {"id":"golden-kolita-lata","name":"Golden Kolita lata 355 ml","desc":"Lata 355 ml bien fría","price":1.6,"fotoUrl":"/fotos/bebidas/golden-kolita-lata.jpg"},
  {"id":"pepsi-botella","name":"Pepsi botella 350 ml","desc":"Botella de vidrio 350 ml bien fría","price":1,"fotoUrl":"/fotos/bebidas/pepsi-botella.jpg"},
  {"id":"7up-botella","name":"7Up botella 350 ml","desc":"Botella de vidrio 350 ml bien fría","price":1,"fotoUrl":"/fotos/bebidas/7up-botella.jpg"},
  {"id":"golden-kolita-botella","name":"Golden Kolita botella 350 ml","desc":"Botella de vidrio 350 ml bien fría","price":1,"fotoUrl":"/fotos/bebidas/golden-kolita-botella.jpg"},
  {"id":"golden-naranja-botella","name":"Golden Naranja botella 350 ml","desc":"Botella de vidrio 350 ml bien fría","price":1,"fotoUrl":"/fotos/bebidas/golden-naranja-botella.jpg"},
  {"id":"golden-uva-botella","name":"Golden Uva botella 350 ml","desc":"Botella de vidrio 350 ml bien fría","price":1,"fotoUrl":"/fotos/bebidas/golden-uva-botella.jpg"},
  {"id":"golden-manzana-botella","name":"Golden Manzana botella 350 ml","desc":"Botella de vidrio 350 ml bien fría","price":1,"fotoUrl":"/fotos/bebidas/golden-manzana-botella.jpg"},
  {"id":"cocacola-peq","name":"Coca-Cola pequeña","desc":"Personal bien fría","price":1.5,"fotoUrl":"/fotos/bebidas/cocacola-peq.jpg"},
  {"id":"glup-limon","name":"Glup Limón Fresh 400 ml","desc":"Refresco 400 ml bien frío","price":1,"fotoUrl":"/fotos/bebidas/glup-limon.jpg"},
  {"id":"glup-kolita","name":"Glup Kolita 400 ml","desc":"Refresco 400 ml bien frío","price":1,"fotoUrl":"/fotos/bebidas/glup-kolita.jpg"},
  {"id":"justy-manzana","name":"Justy Manzana 400 ml","desc":"Jugo 400 ml bien frío","price":1.1,"fotoUrl":"/fotos/bebidas/justy-manzana.jpg"},
  {"id":"justy-naranjada","name":"Justy Naranjada 400 ml","desc":"Jugo 400 ml bien frío","price":1.1,"fotoUrl":"/fotos/bebidas/justy-naranjada.jpg"},
  {"id":"justy-pera","name":"Justy Pera 400 ml","desc":"Jugo 400 ml bien frío","price":1.1,"fotoUrl":"/fotos/bebidas/justy-pera.jpg"},
  {"id":"yukery-durazno","name":"Yukery Durazno 250 ml","desc":"Botella de vidrio 250 ml bien fría","price":1.5,"fotoUrl":"/fotos/bebidas/yukery-durazno.jpg"},
  {"id":"yukery-naranjada","name":"Yukery Naranjada 250 ml","desc":"Botella de vidrio 250 ml bien fría","price":1.5,"fotoUrl":"/fotos/bebidas/yukery-naranjada.jpg"},
  {"id":"yukery-manzana","name":"Yukery Manzana 250 ml","desc":"Botella de vidrio 250 ml bien fría","price":1.5,"fotoUrl":"/fotos/bebidas/yukery-manzana.jpg"},
  {"id":"yukery-pera","name":"Yukery Pera 250 ml","desc":"Botella de vidrio 250 ml bien fría","price":1.5,"fotoUrl":"/fotos/bebidas/yukery-pera.jpg"},
  {"id":"yukery-lata-355","name":"Yukery Durazno lata 355 ml","desc":"Jugo de durazno en lata 355 ml bien frío","price":1.7,"fotoUrl":"/fotos/bebidas/yukery-lata-355.jpg"},
  {"id":"agua","name":"Agua mineral Bonao","desc":"Botella personal bien fría","price":1,"fotoUrl":"/fotos/bebidas/agua.jpg"},
  {"id":"agua-minalba","name":"Agua Minalba 355 ml","desc":"Agua mineral 355 ml bien fría","price":1.2,"fotoUrl":"/fotos/bebidas/agua-minalba.jpg"},
  {"id":"rockstar","name":"Rockstar 355 ml","desc":"Bebida energética en lata","price":1.85,"fotoUrl":"/fotos/bebidas/rockstar.jpg"},
  {"id":"minalba-spark","name":"Minalba Sparkling Naranja 500 ml","desc":"Agua gasificada con naranja","price":2.1,"fotoUrl":"/fotos/bebidas/minalba-spark.jpg"},
  {"id":"gatorade","name":"Gatorade 500 ml","desc":"500 ml bien frío","flavors":["Frutos Tropicales","Mandarina"],"price":2.8,"fotoUrl":"/fotos/bebidas/gatorade.jpg"}
 ]},
 {"id":"cafe","cat":"Café caliente","icono":"☕","foto":"cafe","fotoUrl":"/fotos/cafe.jpg","turnos":["dia","noche"], "items": [
  {"id":"c-marron","name":"Marrón","sizes":[["4 oz",1.1],["8 oz",1.6]]},
  {"id":"c-leche","name":"Café con leche","sizes":[["4 oz",1.3],["8 oz",2.1]]},
  {"id":"c-capuchino","name":"Capuchino","sizes":[["4 oz",1.3],["8 oz",2.1]]},
  {"id":"c-moka","name":"Moka","sizes":[["4 oz",1.6],["8 oz",2.3]]}
 ]},
 {"id":"cafe-frio","cat":"Café frío","icono":"🧋","foto":"cafe-frio","fotoUrl":"/fotos/cafe-frio-domo.jpg","fotoPorProducto":true,"turnos":["dia","noche"], "items": [
  {"id":"cf-frio","name":"Café frío clásico","desc":"12 oz · Nescafé, leche fría y hielo en cubos","price":2.5,"fotoUrl":"/fotos/cafe-frio/cf-frio.jpg"},
  {"id":"cf-moka","name":"Moka frío","desc":"12 oz · Nescafé, chocolate Savoy/Toddy, leche fría y hielo","price":3,"fotoUrl":"/fotos/cafe-frio/cf-moka.jpg"},
  {"id":"cf-bombon","name":"Café frío bombón","desc":"12 oz · Nescafé, leche condensada, leche fría y hielo","price":3,"fotoUrl":"/fotos/cafe-frio/cf-bombon.jpg"}
 ]},
 {"id":"postres","cat":"Postres","icono":"🍮","foto":"postres","fotoUrl":"/fotos/postres.jpg","fotoPorProducto":true,"turnos":["dia","noche"], "items": [
  {"id":"quesillo","name":"Quesillo","desc":"Quesillo casero cremoso con caramelo en vasito","price":1.3,"fotoUrl":"/fotos/postres.jpg"},
  {"id":"torta-tres-leches","name":"Torta tres leches","desc":"Bizcocho esponjoso bañado en tres leches con merengue","price":1.5,"fotoUrl":"/fotos/torta-tres-leches.jpg"}
 ]}
];
