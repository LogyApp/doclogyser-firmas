-- SST › Inspecciones › Botiquín (SST-F-08): el ítem 9 venía repetido del Excel
-- ("Venda de algodón 3 x 5 yardas", igual al ítem 8). Queda como 5 x 5 yardas.
-- Las inspecciones ya guardadas conservan el texto con que se registraron.
-- Se puede ejecutar más de una vez.
UPDATE Maestro_Inspecciones_Item
   SET texto = 'Venda de algodón 5 x 5 yardas'
 WHERE formato = 'botiquin' AND orden = 9 AND texto = 'Venda de algodón 3 x 5 yardas';

SELECT orden, texto, unidad FROM Maestro_Inspecciones_Item WHERE formato = 'botiquin' AND orden IN (8, 9) ORDER BY orden;
