// Menú base de Pa'l Antojo. El enlace y el panel (/admin/) lo usan solo si no pueden leer el menú publicado
// desde el panel (menu.json en Supabase). Para cambiar el menú, usa el panel: no hace falta tocar este archivo.
// Cada categoría: turnos ("dia", "noche" o ambos), icono (mientras no hay foto), foto = fotos/<foto>.jpg o fotoUrl,
// fotoPorProducto (cada producto con su foto), prefijo ("Empanada"/"Hamburguesa": arma el nombre en el pedido).
// Cada producto: price o sizes [[tamaño, precio]], flavors (sabores), extras [{label, price}], agotado.
const MENU_BASE = [
 {"id":"empanadas","cat":"Empanadas","icono":"🥟","foto":"empanadas","fotoUrl":"/fotos/empanada-real.jpg","prefijo":"Empanada","turnos":["dia"], "items": [
  {"id":"e-queso","name":"Queso","desc":"Queso blanco","price":1.6,"priceBs":1500},
  {"id":"e-domino","name":"Dominó","desc":"Caraotas y queso","price":1.6,"priceBs":1500},
  {"id":"e-pollo","name":"Pollo","desc":"Pollo mechado","price":1.6,"priceBs":1500},
  {"id":"e-mechada","name":"Carne mechada","desc":"Falda mechada","price":1.6,"priceBs":1500},
  {"id":"e-pabellon","name":"Pabellón","desc":"Mechada, caraotas, plátano y queso","price":1.6,"priceBs":1500},
  {"id":"e-jamon","name":"Jamón y queso","desc":"Jamón de pierna y queso blanco","price":1.6,"priceBs":1500},
  {"id":"e-molida","name":"Carne molida","desc":"Carne molida guisada","price":1.6,"priceBs":1500},
  {"id":"e-chicharron","name":"Chicharrón","desc":"Chicharrón de cerdo","price":1.6,"priceBs":1500},
  {"id":"e-toc-queso","name":"Tocineta con queso","desc":"Tocineta dorada y queso blanco","price":1.6,"priceBs":1500},
  {"id":"e-toc-pollo","name":"Tocineta con pollo","desc":"Tocineta y pollo mechado","price":1.6,"priceBs":1500},
  {"id":"e-pollo-queso","name":"Pollo con queso","desc":"Pollo mechado y queso blanco","price":1.6,"priceBs":1500},
  {"id":"e-pollo-amarillo","name":"Pollo con queso amarillo","desc":"Pollo mechado y queso amarillo","price":1.6,"priceBs":1500},
  {"id":"e-peluda","name":"Peluda","desc":"Carne mechada y queso amarillo","price":1.6,"priceBs":1500},
  {"id":"e-pernil","name":"Pernil","desc":"Pernil de cerdo desmechado","price":1.6,"priceBs":1500},
  {"id":"e-pizza","name":"Pizza","desc":"Mozzarella, jamón, salsa de tomate y orégano","price":1.6,"priceBs":1500},
  {"id":"e-salchicha","name":"Salchicha","desc":"Salchicha guisada","price":1.6,"priceBs":1500},
  {"id":"e-cazon","name":"Cazón","desc":"Cazón guisado","price":2.66,"priceBs":2500},
  {"id":"e-camaron","name":"Camarón","desc":"Camarón salteado","price":2.66,"priceBs":2500},
  {"id":"e-calamar","name":"Calamar","desc":"Calamar guisado","price":2.66,"priceBs":2500},
  {"id":"e-pulpo","name":"Pulpo","desc":"Pulpo guisado","price":2.66,"priceBs":2500},
  {"id":"e-marinera","name":"Marinera","desc":"Camarón, calamar y pulpo","price":2.66,"priceBs":2500},
  {"id":"e-gigante","name":"Pa'l Antojo","desc":"Asado negro de la casa","price":2.66,"priceBs":2500}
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
 {"id":"jugos","cat":"Jugos y combinaciones","icono":"🧃","foto":"jugos","fotoUrl":"/fotos/jugos-domo.jpg","turnos":["dia","noche"], "items": [
  {"id":"jugoA","name":"Jugo natural","desc":"Parchita, Patilla, Melón, Piña, Lechosa, Tamarindo, Guayaba, Limonada, Papelón con limón","flavors":["Parchita","Patilla","Melón","Piña","Lechosa","Tamarindo","Guayaba","Limonada","Papelón con limón"],"sizes":[["12 oz",1.06,1000],["16 oz",1.6,1500]]},
  {"id":"jugoB","name":"Jugo especial","desc":"Fresa, Mora, Guanábana, Naranja, Durazno","flavors":["Fresa","Mora","Guanábana","Naranja","Durazno"],"sizes":[["12 oz",1.06,1000],["16 oz",1.6,1500]]},
  {"id":"jugoC","name":"Combinación de la casa","desc":"Mezclas de la casa","flavors":["Tropical Antojo (piña, naranja, parchita)","Tres en uno","Fresa-naranja","Lechosa-naranja","Patilla-limón","Mora-fresa"],"sizes":[["12 oz",1.06,1000],["16 oz",1.6,1500]]}
 ]},
 {"id":"frapes","cat":"Frapés","icono":"🍧","foto":"frapes","fotoUrl":"/fotos/frapes-domo.jpg","turnos":["dia","noche"], "items": [
  {"id":"frape-fruta","name":"Frapé con leche condensada","desc":"Granizado cremoso con leche condensada","flavors":["Parchita","Fresa","Mora","Guanábana","Piña","Durazno","Lechosa","Limonada"],"sizes":[["12 oz",1.38,1300],["16 oz",1.91,1800]]},
  {"id":"frape-comb","name":"Frapé combinación","desc":"Mezclas cremosas con leche condensada","flavors":["Mora-fresa","Fresa-naranja","Tropical Antojo (piña, naranja, parchita)","Lechosa-naranja"],"sizes":[["12 oz",1.38,1300],["16 oz",1.91,1800]]}
 ]},
 {"id":"bebidas","cat":"Refrescos y bebidas","icono":"🥤","foto":"bebidas","fotoUrl":"/fotos/bebidas.jpg","fotoPorProducto":true,"turnos":["dia","noche"], "items": [
  {"id":"malta-250","name":"Malta pequeña lata 250 ml","desc":"Maltín Polar 250 ml bien fría","price":1.3,"fotoUrl":"/fotos/bebidas/malta-250.jpg"},
  {"id":"malta-355","name":"Malta mediana lata 355 ml","desc":"Maltín Polar Sleek 355 ml bien fría","price":1.6,"fotoUrl":"/fotos/bebidas/malta-355.jpg"},
  {"id":"cocacola-lata","name":"Coca-Cola lata 355 ml","desc":"Lata 355 ml bien fría","price":1.6,"fotoUrl":"/fotos/bebidas/cocacola-lata.jpg"},
  {"id":"pepsi-lata","name":"Pepsi lata 355 ml","desc":"Lata 355 ml bien fría","price":1.6,"fotoUrl":"/fotos/bebidas/pepsi-lata.jpg"},
  {"id":"golden-kolita-lata","name":"Golden Kolita lata 355 ml","desc":"Lata 355 ml bien fría","price":1.6,"fotoUrl":"/fotos/bebidas/golden-kolita-lata.jpg"},
  {"id":"refresco-botella","name":"Refresco botella 350 ml","desc":"Botella de vidrio 350 ml bien fría","flavors":["Pepsi","7Up","Golden Kolita","Golden Naranja","Golden Uva","Golden Manzana"],"price":1.6,"fotoUrl":"/fotos/bebidas/refresco-botella.jpg"},
  {"id":"cocacola-peq","name":"Coca-Cola pequeña","desc":"Personal bien fría","price":1.1,"fotoUrl":"/fotos/bebidas/cocacola-peq.jpg"},
  {"id":"glup-400","name":"Glup pequeño 400 ml","desc":"Refresco 400 ml bien frío","flavors":["Limón Fresh","Kolita"],"price":1.1,"fotoUrl":"/fotos/bebidas/glup-400.jpg"},
  {"id":"yusty-peq","name":"Justy 400 ml","desc":"Jugo 400 ml bien frío","flavors":["Sabor Manzana","Sabor Durazno","Sabor Pera"],"price":1.1,"fotoUrl":"/fotos/bebidas/yusty-peq.jpg"},
  {"id":"yukery-durazno","name":"Yukery 250 ml","desc":"Botella de vidrio 250 ml bien fría","flavors":["Sabor Manzana","Naranjada","Sabor Pera"],"price":1.1,"fotoUrl":"/fotos/bebidas/yukery-durazno.jpg"},
  {"id":"agua","name":"Agua mineral Bonao","desc":"Botella personal bien fría","price":1,"fotoUrl":"/fotos/bebidas/agua.jpg"},
  {"id":"rockstar","name":"Rockstar 355 ml","desc":"Bebida energética en lata","price":1.85,"fotoUrl":"/fotos/bebidas/rockstar.jpg"},
  {"id":"minalba-spark","name":"Minalba Sparkling Naranja 500 ml","desc":"Agua gasificada con naranja","price":2.1,"fotoUrl":"/fotos/bebidas/minalba-spark.jpg"},
  {"id":"gatorade","name":"Gatorade 500 ml","desc":"Frutos Tropicales · 500 ml bien frío","price":2.1,"fotoUrl":"/fotos/bebidas/gatorade.jpg"}
 ]},
 {"id":"cafe","cat":"Café caliente","icono":"☕","foto":"cafe","fotoUrl":"/fotos/cafe.jpg","turnos":["dia","noche"], "items": [
  {"id":"c-negrito","name":"Negrito o guayoyo","flavors":["Negrito","Guayoyo"],"sizes":[["4 oz",0.8],["8 oz",1.3]]},
  {"id":"c-marron","name":"Marrón","sizes":[["4 oz",1.1],["8 oz",1.6]]},
  {"id":"c-marronc","name":"Marrón claro","sizes":[["4 oz",1.1],["8 oz",1.8]]},
  {"id":"c-leche","name":"Café con leche o capuchino","flavors":["Café con leche","Capuchino"],"sizes":[["4 oz",1.3],["8 oz",2.1]]},
  {"id":"c-moka","name":"Moka o Café Pa'l Antojo","flavors":["Moka","Café Pa'l Antojo"],"sizes":[["4 oz",1.6],["8 oz",2.3]]}
 ]},
 {"id":"cafe-frio","cat":"Café frío","icono":"🧋","foto":"cafe-frio","fotoUrl":"/fotos/cafe-frio-domo.jpg","fotoPorProducto":true,"turnos":["dia","noche"], "items": [
  {"id":"cf-frio","name":"Café frío clásico","desc":"12 oz · Nescafé, leche fría y hielo en cubos","price":2.5,"fotoUrl":"/fotos/cafe-frio/cf-frio.jpg"},
  {"id":"cf-moka","name":"Moka frío","desc":"12 oz · Nescafé, chocolate Savoy/Toddy, leche fría y hielo","price":3,"fotoUrl":"/fotos/cafe-frio/cf-moka.jpg"},
  {"id":"cf-bombon","name":"Café frío bombón","desc":"12 oz · Nescafé, leche condensada, leche fría y hielo","price":3,"fotoUrl":"/fotos/cafe-frio/cf-bombon.jpg"}
 ]},
 {"id":"postres","cat":"Postres","icono":"🍫","foto":"postres","fotoUrl":"/fotos/postres.jpg","turnos":["dia","noche"],"oculta":true, "items": [
  {"id":"teq-guayaba","name":"Tequeño de guayaba","desc":"Por unidad","price":0.55},
  {"id":"teq-guayaba-queso","name":"Tequeño de guayaba con queso","desc":"Por unidad","price":0.65},
  {"id":"teq-nutella","name":"Tequeño de Nutella","desc":"Por unidad","price":0.8},
  {"id":"teq-arequipe-queso","name":"Tequeño de arequipe con queso","desc":"Por unidad","price":0.8}
 ]}
];
