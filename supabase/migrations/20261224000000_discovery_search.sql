-- Finding a court the way players look for one (docs/specs/courts-catalog.md, "Search and
-- filters"; blind tester review 2026-12-16, items 3 and 6).
--
-- 1. find_courts: the map and list filters (surface, indoor, lights, access, open today)
--    run on the server across up to 10 km from the coarsened map center, so a filter no
--    longer sees only the courts the app happened to load. When nothing matches inside
--    the radius it returns the nearest matches anywhere (beyond_radius = true), so the
--    app can say "Nothing within 10 km. Nearest: Sutton East, 14 km".
-- 2. neighborhoods: the 262 NYC 2020 Neighborhood Tabulation Areas (NYC Open Data
--    9nt8-h7nd, public domain) plus the five boroughs, each a center and a radius, with
--    lower-case match keys (aliases): the name, each hyphen part, the name without its
--    parenthesis, and curated nicknames ("les", "uws", "fidi", "bed stuy").
-- 3. search_courts, replaced: whole-word name matches first, then courts near a place the
--    query names exactly (a neighborhood, park or borough), then other name matches, then
--    typo-tolerant (pg_trgm) name and place matches. It also returns the season and the
--    matched place, so the list can say "Closed for the season, reopens Apr 7" and "Near
--    Park Slope".
--
-- Every function here is SECURITY INVOKER, so the courts RLS policy applies: private,
-- removed, rejected and opted-out courts never come back (Rule 1, Rule 4), and the same
-- filter is repeated in each query as defense in depth. No new SECURITY DEFINER function.
-- Coordinates sent in are rounded to 3 decimals (about 110 m) again here, whatever the
-- client sent. Nothing is stored about who searched or from where.

create extension if not exists pg_trgm with schema extensions;

-- Match key for search: lower case, apostrophes dropped, "&" as "and", every other run of
-- punctuation or space as one space. "Hell's Kitchen" and "hells  kitchen" are both
-- "hells kitchen". The output holds only a to z, 0 to 9 and single spaces, so it is safe
-- inside LIKE patterns.
create function public.search_key(p text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select btrim(regexp_replace(
    replace(regexp_replace(lower(coalesce(p, '')), '[''’]', '', 'g'), '&', ' and '),
    '[^a-z0-9]+', ' ', 'g'))
$$;

revoke all on function public.search_key(text) from public;
grant execute on function public.search_key(text) to anon, authenticated;

-- Places a player might type: NYC neighborhoods (2020 NTAs), big parks, and the boroughs.
-- Public reference data, read-only for clients; nothing here is about a user.
create table public.neighborhoods (
  id smallint generated always as identity primary key,
  name text not null check (char_length(name) between 1 and 120),
  borough text not null check (borough in ('Bronx', 'Brooklyn', 'Manhattan', 'Queens', 'Staten Island')),
  -- borough, neighborhood (NTA type 0), park (9), cemetery (7), airport (8), special (5, 6).
  kind text not null check (kind in ('borough', 'neighborhood', 'park', 'cemetery', 'airport', 'special')),
  center extensions.geography(point, 4326) not null,
  -- Approximate radius of the area around its center, used as the "near" distance.
  radius_m integer not null check (radius_m between 100 and 30000),
  -- Match keys, each already in search_key form.
  aliases text[] not null check (cardinality(aliases) between 1 and 20),
  source_name text not null,
  source_license text not null,
  unique (borough, kind, name)
);

create index neighborhoods_center_gix on public.neighborhoods using gist (center);

alter table public.neighborhoods enable row level security;
create policy neighborhoods_public_read on public.neighborhoods
  for select to anon, authenticated using (true);
revoke all on public.neighborhoods from anon, authenticated;
grant select on public.neighborhoods to anon, authenticated;

-- Borough centers for ordering only; borough matches use courts.borough, or the nearest
-- neighborhood's borough for rows without one (OpenStreetMap rows).
insert into public.neighborhoods (name, borough, kind, center, radius_m, aliases, source_name, source_license)
select v.name, v.name, 'borough', extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)::extensions.geography,
       v.r, v.aliases, 'paume_curated', 'facts'
from (values
  ('Manhattan', 40.78310, -73.97120, 8000, array['manhattan']),
  ('Brooklyn', 40.65010, -73.94960, 12000, array['brooklyn', 'bk']),
  ('Queens', 40.72820, -73.79490, 14000, array['queens']),
  ('Bronx', 40.84480, -73.86480, 9000, array['bronx', 'the bronx']),
  ('Staten Island', 40.57950, -74.15020, 11000, array['staten island'])
) as v(name, lat, lng, r, aliases);

-- NYC 2020 Neighborhood Tabulation Areas: name, borough, kind, centroid, approximate
-- radius, match keys. Source: NYC Open Data 9nt8-h7nd (NYC Department of City Planning),
-- public domain, pulled 2026-12-16. Curated nicknames added: les, uws, ues, fidi, wall
-- street, times square, midtown east, brooklyn bridge park, bed stuy, central harlem,
-- spanish harlem, flushing meadows, us open.
insert into public.neighborhoods (name, borough, kind, center, radius_m, aliases, source_name, source_license)
select v.name, v.borough, v.kind, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)::extensions.geography,
       v.r, v.aliases, 'nyc_open_data_nta_2020', 'public-domain'
from (values
  ('Greenpoint', 'Brooklyn', 'neighborhood', 40.73455, -73.94906, 1269, array['greenpoint']),
  ('Williamsburg', 'Brooklyn', 'neighborhood', 40.71510, -73.96288, 1102, array['williamsburg']),
  ('South Williamsburg', 'Brooklyn', 'neighborhood', 40.70327, -73.95565, 1111, array['south williamsburg']),
  ('East Williamsburg', 'Brooklyn', 'neighborhood', 40.71535, -73.93029, 1523, array['east williamsburg']),
  ('Brooklyn Heights', 'Brooklyn', 'neighborhood', 40.69658, -73.99467, 777, array['brooklyn heights', 'brooklyn bridge park']),
  ('Downtown Brooklyn-DUMBO-Boerum Hill', 'Brooklyn', 'neighborhood', 40.69806, -73.98620, 1303, array['downtown brooklyn dumbo boerum hill', 'downtown brooklyn', 'dumbo', 'boerum hill']),
  ('Fort Greene', 'Brooklyn', 'neighborhood', 40.69291, -73.97494, 901, array['fort greene']),
  ('Clinton Hill', 'Brooklyn', 'neighborhood', 40.69084, -73.96361, 991, array['clinton hill']),
  ('Brooklyn Navy Yard', 'Brooklyn', 'special', 40.70286, -73.97449, 786, array['brooklyn navy yard']),
  ('Bedford-Stuyvesant (West)', 'Brooklyn', 'neighborhood', 40.68978, -73.95058, 1231, array['bedford stuyvesant west', 'bedford stuyvesant', 'bed stuy', 'bedstuy']),
  ('Bedford-Stuyvesant (East)', 'Brooklyn', 'neighborhood', 40.68775, -73.93185, 1316, array['bedford stuyvesant east', 'bedford stuyvesant', 'bed stuy', 'bedstuy']),
  ('Bushwick (West)', 'Brooklyn', 'neighborhood', 40.70063, -73.92677, 1281, array['bushwick west', 'bushwick']),
  ('Bushwick (East)', 'Brooklyn', 'neighborhood', 40.69043, -73.91231, 1236, array['bushwick east', 'bushwick']),
  ('The Evergreens Cemetery', 'Brooklyn', 'cemetery', 40.68322, -73.90070, 647, array['the evergreens cemetery']),
  ('Cypress Hills', 'Brooklyn', 'neighborhood', 40.68181, -73.88645, 1585, array['cypress hills']),
  ('East New York (North)', 'Brooklyn', 'neighborhood', 40.67366, -73.88840, 1228, array['east new york north', 'east new york']),
  ('East New York-New Lots', 'Brooklyn', 'neighborhood', 40.65936, -73.88886, 1775, array['east new york new lots', 'east new york', 'new lots']),
  ('Spring Creek-Starrett City', 'Brooklyn', 'neighborhood', 40.64631, -73.88159, 1290, array['spring creek starrett city', 'spring creek', 'starrett city']),
  ('East New York-City Line', 'Brooklyn', 'neighborhood', 40.66419, -73.86582, 1560, array['east new york city line', 'east new york', 'city line']),
  ('Highland Park-Cypress Hills Cemeteries (South)', 'Brooklyn', 'cemetery', 40.68857, -73.87822, 906, array['highland park cypress hills cemeteries south', 'highland park', 'cypress hills cemeteries south', 'cypress hills cemeteries', 'highland park cypress hills cemeteries']),
  ('Carroll Gardens-Cobble Hill-Gowanus-Red Hook', 'Brooklyn', 'neighborhood', 40.67563, -74.00924, 1694, array['carroll gardens cobble hill gowanus red hook', 'carroll gardens', 'cobble hill', 'gowanus', 'red hook']),
  ('Park Slope', 'Brooklyn', 'neighborhood', 40.67317, -73.97739, 1319, array['park slope']),
  ('Windsor Terrace-South Slope', 'Brooklyn', 'neighborhood', 40.65573, -73.97821, 1079, array['windsor terrace south slope', 'windsor terrace', 'south slope']),
  ('Sunset Park (West)', 'Brooklyn', 'neighborhood', 40.65568, -74.01208, 1902, array['sunset park west', 'sunset park']),
  ('Sunset Park (Central)', 'Brooklyn', 'neighborhood', 40.64124, -74.00958, 1157, array['sunset park central', 'sunset park']),
  ('Green-Wood Cemetery', 'Brooklyn', 'cemetery', 40.65298, -73.99130, 919, array['green wood cemetery', 'green', 'wood cemetery']),
  ('Prospect Heights', 'Brooklyn', 'neighborhood', 40.67627, -73.96770, 676, array['prospect heights']),
  ('Crown Heights (North)', 'Brooklyn', 'neighborhood', 40.67417, -73.93860, 1737, array['crown heights north', 'crown heights']),
  ('Lincoln Terrace Park', 'Brooklyn', 'park', 40.66683, -73.92656, 230, array['lincoln terrace park']),
  ('Crown Heights (South)', 'Brooklyn', 'neighborhood', 40.66678, -73.94684, 1437, array['crown heights south', 'crown heights']),
  ('Prospect Lefferts Gardens-Wingate', 'Brooklyn', 'neighborhood', 40.65992, -73.94763, 1352, array['prospect lefferts gardens wingate', 'prospect lefferts gardens', 'wingate']),
  ('Bay Ridge', 'Brooklyn', 'neighborhood', 40.62802, -74.02907, 1944, array['bay ridge']),
  ('Dyker Heights', 'Brooklyn', 'neighborhood', 40.62534, -74.01228, 1286, array['dyker heights']),
  ('Fort Hamilton', 'Brooklyn', 'special', 40.60891, -74.02837, 747, array['fort hamilton']),
  ('Dyker Beach Park', 'Brooklyn', 'park', 40.60874, -74.01925, 826, array['dyker beach park']),
  ('Bensonhurst', 'Brooklyn', 'neighborhood', 40.61261, -73.99385, 1532, array['bensonhurst']),
  ('Bath Beach', 'Brooklyn', 'neighborhood', 40.60241, -74.00866, 1101, array['bath beach']),
  ('Gravesend (West)', 'Brooklyn', 'neighborhood', 40.59570, -73.99108, 1283, array['gravesend west', 'gravesend']),
  ('Sunset Park (East)-Borough Park (West)', 'Brooklyn', 'neighborhood', 40.64074, -73.99951, 861, array['sunset park east borough park west', 'sunset park east', 'sunset park', 'borough park west', 'borough park', 'sunset park borough park']),
  ('Borough Park', 'Brooklyn', 'neighborhood', 40.63268, -73.98919, 1301, array['borough park']),
  ('Kensington', 'Brooklyn', 'neighborhood', 40.64195, -73.97595, 942, array['kensington']),
  ('Mapleton-Midwood (West)', 'Brooklyn', 'neighborhood', 40.62104, -73.97403, 1157, array['mapleton midwood west', 'mapleton', 'midwood west', 'midwood', 'mapleton midwood']),
  ('Gravesend (South)', 'Brooklyn', 'neighborhood', 40.58796, -73.98386, 1690, array['gravesend south', 'gravesend']),
  ('Coney Island-Sea Gate', 'Brooklyn', 'neighborhood', 40.57549, -73.98536, 2253, array['coney island sea gate', 'coney island', 'sea gate']),
  ('Brighton Beach', 'Brooklyn', 'neighborhood', 40.57834, -73.96021, 693, array['brighton beach']),
  ('Calvert Vaux Park', 'Brooklyn', 'park', 40.58355, -73.99395, 510, array['calvert vaux park']),
  ('Flatbush', 'Brooklyn', 'neighborhood', 40.64219, -73.95707, 1527, array['flatbush']),
  ('Flatbush (West)-Ditmas Park-Parkville', 'Brooklyn', 'neighborhood', 40.63735, -73.96690, 1418, array['flatbush west ditmas park parkville', 'flatbush west', 'flatbush', 'ditmas park', 'parkville', 'flatbush ditmas park parkville']),
  ('Midwood', 'Brooklyn', 'neighborhood', 40.62103, -73.95608, 1120, array['midwood']),
  ('Gravesend (East)-Homecrest', 'Brooklyn', 'neighborhood', 40.59698, -73.96871, 1401, array['gravesend east homecrest', 'gravesend east', 'gravesend', 'homecrest', 'gravesend homecrest']),
  ('Madison', 'Brooklyn', 'neighborhood', 40.60562, -73.94635, 1079, array['madison']),
  ('Sheepshead Bay-Manhattan Beach-Gerritsen Beach', 'Brooklyn', 'neighborhood', 40.58718, -73.93297, 1776, array['sheepshead bay manhattan beach gerritsen beach', 'sheepshead bay', 'manhattan beach', 'gerritsen beach']),
  ('Ocean Hill', 'Brooklyn', 'neighborhood', 40.67691, -73.91294, 1116, array['ocean hill']),
  ('Brownsville', 'Brooklyn', 'neighborhood', 40.66415, -73.91043, 1299, array['brownsville']),
  ('East Flatbush-Erasmus', 'Brooklyn', 'neighborhood', 40.64747, -73.95003, 990, array['east flatbush erasmus', 'east flatbush', 'erasmus']),
  ('East Flatbush-Farragut', 'Brooklyn', 'neighborhood', 40.63893, -73.93551, 967, array['east flatbush farragut', 'east flatbush', 'farragut']),
  ('East Flatbush-Rugby', 'Brooklyn', 'neighborhood', 40.65085, -73.92990, 1315, array['east flatbush rugby', 'east flatbush', 'rugby']),
  ('East Flatbush-Remsen Village', 'Brooklyn', 'neighborhood', 40.65625, -73.91940, 1203, array['east flatbush remsen village', 'east flatbush', 'remsen village']),
  ('Holy Cross Cemetery', 'Brooklyn', 'cemetery', 40.64704, -73.93863, 458, array['holy cross cemetery']),
  ('Flatlands', 'Brooklyn', 'neighborhood', 40.62824, -73.92964, 1642, array['flatlands']),
  ('Marine Park-Mill Basin-Bergen Beach', 'Brooklyn', 'neighborhood', 40.61518, -73.91152, 1963, array['marine park mill basin bergen beach', 'marine park', 'mill basin', 'bergen beach']),
  ('Canarsie', 'Brooklyn', 'neighborhood', 40.64386, -73.89265, 1663, array['canarsie']),
  ('Marine Park-Plumb Island', 'Brooklyn', 'park', 40.59236, -73.91753, 2185, array['marine park plumb island', 'marine park', 'plumb island']),
  ('McGuire Fields', 'Brooklyn', 'park', 40.61267, -73.89579, 919, array['mcguire fields']),
  ('Canarsie Park & Pier', 'Brooklyn', 'park', 40.63115, -73.88653, 1021, array['canarsie park and pier']),
  ('Prospect Park', 'Brooklyn', 'park', 40.66098, -73.97191, 1370, array['prospect park']),
  ('Barren Island-Floyd Bennett Field', 'Brooklyn', 'park', 40.60138, -73.89954, 1756, array['barren island floyd bennett field', 'barren island', 'floyd bennett field']),
  ('Jamaica Bay (West)', 'Brooklyn', 'park', 40.61360, -73.84749, 3167, array['jamaica bay west', 'jamaica bay']),
  ('Shirley Chisholm State Park', 'Brooklyn', 'park', 40.64338, -73.87023, 1018, array['shirley chisholm state park']),
  ('Mott Haven-Port Morris', 'Bronx', 'neighborhood', 40.80547, -73.91403, 1289, array['mott haven port morris', 'mott haven', 'port morris']),
  ('Melrose', 'Bronx', 'neighborhood', 40.81964, -73.91335, 1064, array['melrose']),
  ('Hunts Point', 'Bronx', 'neighborhood', 40.80696, -73.88993, 1469, array['hunts point']),
  ('Longwood', 'Bronx', 'neighborhood', 40.82096, -73.89518, 1021, array['longwood']),
  ('North & South Brother Islands', 'Bronx', 'park', 40.80080, -73.90365, 502, array['north and south brother islands']),
  ('Morrisania', 'Bronx', 'neighborhood', 40.82515, -73.90808, 894, array['morrisania']),
  ('Claremont Village-Claremont (East)', 'Bronx', 'neighborhood', 40.83847, -73.90411, 873, array['claremont village claremont east', 'claremont village', 'claremont east', 'claremont', 'claremont village claremont']),
  ('Crotona Park East', 'Bronx', 'neighborhood', 40.83190, -73.88706, 985, array['crotona park east']),
  ('Crotona Park', 'Bronx', 'park', 40.83825, -73.89507, 614, array['crotona park']),
  ('Concourse-Concourse Village', 'Bronx', 'neighborhood', 40.82581, -73.92276, 1355, array['concourse concourse village', 'concourse', 'concourse village']),
  ('Highbridge', 'Bronx', 'neighborhood', 40.83783, -73.92730, 961, array['highbridge']),
  ('Mount Eden-Claremont (West)', 'Bronx', 'neighborhood', 40.83996, -73.91225, 757, array['mount eden claremont west', 'mount eden', 'claremont west', 'claremont', 'mount eden claremont']),
  ('Yankee Stadium-Macombs Dam Park', 'Bronx', 'park', 40.83077, -73.92654, 576, array['yankee stadium macombs dam park', 'yankee stadium', 'macombs dam park']),
  ('Claremont Park', 'Bronx', 'park', 40.83952, -73.90751, 338, array['claremont park']),
  ('University Heights (South)-Morris Heights', 'Bronx', 'neighborhood', 40.85063, -73.91941, 981, array['university heights south morris heights', 'university heights south', 'university heights', 'morris heights', 'university heights morris heights']),
  ('Mount Hope', 'Bronx', 'neighborhood', 40.84881, -73.90580, 780, array['mount hope']),
  ('Fordham Heights', 'Bronx', 'neighborhood', 40.85874, -73.89915, 600, array['fordham heights']),
  ('West Farms', 'Bronx', 'neighborhood', 40.84201, -73.87564, 822, array['west farms']),
  ('Tremont', 'Bronx', 'neighborhood', 40.84703, -73.89074, 862, array['tremont']),
  ('Belmont', 'Bronx', 'neighborhood', 40.85788, -73.88614, 1057, array['belmont']),
  ('University Heights (North)-Fordham', 'Bronx', 'neighborhood', 40.86436, -73.90632, 1212, array['university heights north fordham', 'university heights north', 'university heights', 'fordham', 'university heights fordham']),
  ('Bedford Park', 'Bronx', 'neighborhood', 40.87544, -73.89287, 1085, array['bedford park']),
  ('Norwood', 'Bronx', 'neighborhood', 40.87810, -73.88172, 1139, array['norwood']),
  ('Kingsbridge Heights-Van Cortlandt Village', 'Bronx', 'neighborhood', 40.87804, -73.89789, 1004, array['kingsbridge heights van cortlandt village', 'kingsbridge heights', 'van cortlandt village']),
  ('Kingsbridge-Marble Hill', 'Bronx', 'neighborhood', 40.87813, -73.90884, 1030, array['kingsbridge marble hill', 'kingsbridge', 'marble hill']),
  ('Riverdale-Spuyten Duyvil', 'Bronx', 'neighborhood', 40.89199, -73.91187, 2213, array['riverdale spuyten duyvil', 'riverdale', 'spuyten duyvil']),
  ('Soundview-Bruckner-Bronx River', 'Bronx', 'neighborhood', 40.83079, -73.87260, 1268, array['soundview bruckner bronx river', 'soundview', 'bruckner', 'bronx river']),
  ('Soundview-Clason Point', 'Bronx', 'neighborhood', 40.81114, -73.85629, 1237, array['soundview clason point', 'soundview', 'clason point']),
  ('Castle Hill-Unionport', 'Bronx', 'neighborhood', 40.82322, -73.84358, 1273, array['castle hill unionport', 'castle hill', 'unionport']),
  ('Parkchester', 'Bronx', 'neighborhood', 40.83739, -73.85872, 537, array['parkchester']),
  ('Soundview Park', 'Bronx', 'park', 40.81862, -73.87033, 834, array['soundview park']),
  ('Westchester Square', 'Bronx', 'neighborhood', 40.83717, -73.84255, 1209, array['westchester square']),
  ('Throgs Neck-Schuylerville', 'Bronx', 'neighborhood', 40.82059, -73.81176, 2294, array['throgs neck schuylerville', 'throgs neck', 'schuylerville']),
  ('Pelham Bay-Country Club-City Island', 'Bronx', 'neighborhood', 40.84730, -73.79915, 2390, array['pelham bay country club city island', 'pelham bay', 'country club', 'city island']),
  ('Co-op City', 'Bronx', 'neighborhood', 40.87208, -73.82683, 1494, array['co op city']),
  ('Hart Island', 'Bronx', 'cemetery', 40.85409, -73.77496, 833, array['hart island']),
  ('Ferry Point Park-St. Raymond Cemetery', 'Bronx', 'park', 40.81450, -73.83438, 1304, array['ferry point park st raymond cemetery', 'ferry point park', 'st raymond cemetery']),
  ('Pelham Parkway-Van Nest', 'Bronx', 'neighborhood', 40.84817, -73.86591, 1025, array['pelham parkway van nest', 'pelham parkway', 'van nest']),
  ('Morris Park', 'Bronx', 'neighborhood', 40.85145, -73.84791, 1168, array['morris park']),
  ('Pelham Gardens', 'Bronx', 'neighborhood', 40.86391, -73.84693, 1311, array['pelham gardens']),
  ('Allerton', 'Bronx', 'neighborhood', 40.86291, -73.86517, 784, array['allerton']),
  ('Hutchinson Metro Center', 'Bronx', 'special', 40.85179, -73.83649, 1136, array['hutchinson metro center']),
  ('Williamsbridge-Olinville', 'Bronx', 'neighborhood', 40.88133, -73.86120, 1427, array['williamsbridge olinville', 'williamsbridge', 'olinville']),
  ('Eastchester-Edenwald-Baychester', 'Bronx', 'neighborhood', 40.88356, -73.82832, 2546, array['eastchester edenwald baychester', 'eastchester', 'edenwald', 'baychester']),
  ('Wakefield-Woodlawn', 'Bronx', 'neighborhood', 40.90044, -73.85785, 1627, array['wakefield woodlawn', 'wakefield', 'woodlawn']),
  ('Woodlawn Cemetery', 'Bronx', 'cemetery', 40.88881, -73.87449, 926, array['woodlawn cemetery']),
  ('Van Cortlandt Park', 'Bronx', 'park', 40.89402, -73.88411, 1593, array['van cortlandt park']),
  ('Bronx Park', 'Bronx', 'park', 40.85599, -73.87382, 2053, array['bronx park']),
  ('Pelham Bay Park', 'Bronx', 'park', 40.86545, -73.79769, 2779, array['pelham bay park']),
  ('Financial District-Battery Park City', 'Manhattan', 'neighborhood', 40.70559, -74.01045, 1391, array['financial district battery park city', 'financial district', 'battery park city', 'fidi', 'wall street', 'downtown manhattan']),
  ('Tribeca-Civic Center', 'Manhattan', 'neighborhood', 40.71633, -74.00757, 887, array['tribeca civic center', 'tribeca', 'civic center']),
  ('The Battery-Governors Island-Ellis Island-Liberty Island', 'Manhattan', 'park', 40.69394, -74.01893, 1975, array['the battery governors island ellis island liberty island', 'the battery', 'governors island', 'ellis island', 'liberty island']),
  ('SoHo-Little Italy-Hudson Square', 'Manhattan', 'neighborhood', 40.72408, -74.00432, 949, array['soho little italy hudson square', 'soho', 'little italy', 'hudson square']),
  ('Greenwich Village', 'Manhattan', 'neighborhood', 40.73000, -73.99513, 734, array['greenwich village']),
  ('West Village', 'Manhattan', 'neighborhood', 40.73631, -74.00924, 801, array['west village']),
  ('Chinatown-Two Bridges', 'Manhattan', 'neighborhood', 40.71162, -73.99408, 717, array['chinatown two bridges', 'chinatown', 'two bridges']),
  ('Lower East Side', 'Manhattan', 'neighborhood', 40.71560, -73.98261, 1032, array['lower east side', 'les']),
  ('East Village', 'Manhattan', 'neighborhood', 40.72365, -73.97580, 1200, array['east village']),
  ('Chelsea-Hudson Yards', 'Manhattan', 'neighborhood', 40.74981, -74.00701, 1405, array['chelsea hudson yards', 'chelsea', 'hudson yards']),
  ('Hell''s Kitchen', 'Manhattan', 'neighborhood', 40.76641, -73.99642, 1031, array['hells kitchen']),
  ('Midtown South-Flatiron-Union Square', 'Manhattan', 'neighborhood', 40.74289, -73.98973, 985, array['midtown south flatiron union square', 'midtown south', 'flatiron', 'union square']),
  ('Midtown-Times Square', 'Manhattan', 'neighborhood', 40.75851, -73.98143, 1117, array['midtown times square', 'midtown', 'times square']),
  ('Stuyvesant Town-Peter Cooper Village', 'Manhattan', 'neighborhood', 40.73135, -73.97385, 863, array['stuyvesant town peter cooper village', 'stuyvesant town', 'peter cooper village']),
  ('Gramercy', 'Manhattan', 'neighborhood', 40.73642, -73.98394, 665, array['gramercy']),
  ('Murray Hill-Kips Bay', 'Manhattan', 'neighborhood', 40.74052, -73.97122, 1244, array['murray hill kips bay', 'murray hill', 'kips bay']),
  ('East Midtown-Turtle Bay', 'Manhattan', 'neighborhood', 40.75519, -73.96720, 834, array['east midtown turtle bay', 'east midtown', 'turtle bay', 'midtown east']),
  ('United Nations', 'Manhattan', 'special', 40.74951, -73.96642, 348, array['united nations']),
  ('Upper West Side-Lincoln Square', 'Manhattan', 'neighborhood', 40.77515, -73.98840, 892, array['upper west side lincoln square', 'upper west side', 'lincoln square', 'uws']),
  ('Upper West Side (Central)', 'Manhattan', 'neighborhood', 40.78696, -73.97986, 1151, array['upper west side central', 'upper west side', 'uws']),
  ('Upper West Side-Manhattan Valley', 'Manhattan', 'neighborhood', 40.80036, -73.96923, 766, array['upper west side manhattan valley', 'upper west side', 'manhattan valley', 'uws']),
  ('Upper East Side-Lenox Hill-Roosevelt Island', 'Manhattan', 'neighborhood', 40.76140, -73.95288, 1442, array['upper east side lenox hill roosevelt island', 'upper east side', 'lenox hill', 'roosevelt island', 'ues']),
  ('Upper East Side-Carnegie Hill', 'Manhattan', 'neighborhood', 40.77546, -73.96053, 1463, array['upper east side carnegie hill', 'upper east side', 'carnegie hill', 'ues']),
  ('Upper East Side-Yorkville', 'Manhattan', 'neighborhood', 40.77857, -73.94400, 837, array['upper east side yorkville', 'upper east side', 'yorkville', 'ues']),
  ('Morningside Heights', 'Manhattan', 'neighborhood', 40.80997, -73.96304, 940, array['morningside heights']),
  ('Manhattanville-West Harlem', 'Manhattan', 'neighborhood', 40.81989, -73.95640, 715, array['manhattanville west harlem', 'manhattanville', 'west harlem']),
  ('Hamilton Heights-Sugar Hill', 'Manhattan', 'neighborhood', 40.82845, -73.94997, 861, array['hamilton heights sugar hill', 'hamilton heights', 'sugar hill']),
  ('Harlem (South)', 'Manhattan', 'neighborhood', 40.80366, -73.95130, 809, array['harlem south', 'harlem', 'central harlem']),
  ('Harlem (North)', 'Manhattan', 'neighborhood', 40.82717, -73.93688, 1608, array['harlem north', 'harlem', 'central harlem']),
  ('East Harlem (South)', 'Manhattan', 'neighborhood', 40.78816, -73.94238, 870, array['east harlem south', 'east harlem', 'spanish harlem', 'el barrio']),
  ('East Harlem (North)', 'Manhattan', 'neighborhood', 40.80475, -73.93418, 1562, array['east harlem north', 'east harlem', 'spanish harlem', 'el barrio']),
  ('Randall''s Island', 'Manhattan', 'park', 40.79187, -73.92582, 1170, array['randalls island']),
  ('Washington Heights (South)', 'Manhattan', 'neighborhood', 40.84236, -73.94331, 1110, array['washington heights south', 'washington heights']),
  ('Washington Heights (North)', 'Manhattan', 'neighborhood', 40.85753, -73.93683, 1244, array['washington heights north', 'washington heights']),
  ('Inwood', 'Manhattan', 'neighborhood', 40.86337, -73.91702, 975, array['inwood']),
  ('Highbridge Park', 'Manhattan', 'park', 40.84567, -73.93101, 1733, array['highbridge park']),
  ('Inwood Hill Park', 'Manhattan', 'park', 40.87443, -73.92083, 869, array['inwood hill park']),
  ('Central Park', 'Manhattan', 'park', 40.78247, -73.96591, 2015, array['central park']),
  ('Astoria (North)-Ditmars-Steinway', 'Queens', 'neighborhood', 40.78181, -73.89562, 1523, array['astoria north ditmars steinway', 'astoria north', 'astoria', 'ditmars', 'steinway', 'astoria ditmars steinway']),
  ('Old Astoria-Hallets Point', 'Queens', 'neighborhood', 40.77269, -73.93186, 755, array['old astoria hallets point', 'old astoria', 'hallets point']),
  ('Astoria (Central)', 'Queens', 'neighborhood', 40.76577, -73.92375, 1146, array['astoria central', 'astoria']),
  ('Astoria (East)-Woodside (North)', 'Queens', 'neighborhood', 40.76002, -73.90533, 1138, array['astoria east woodside north', 'astoria east', 'astoria', 'woodside north', 'woodside', 'astoria woodside']),
  ('Queensbridge-Ravenswood-Dutch Kills', 'Queens', 'neighborhood', 40.75929, -73.93751, 1268, array['queensbridge ravenswood dutch kills', 'queensbridge', 'ravenswood', 'dutch kills']),
  ('Rikers Island', 'Bronx', 'special', 40.79329, -73.88050, 926, array['rikers island']),
  ('Sunnyside Yards (North)', 'Queens', 'special', 40.75192, -73.92239, 1103, array['sunnyside yards north', 'sunnyside yards']),
  ('St. Michael''s Cemetery', 'Queens', 'cemetery', 40.76353, -73.89872, 432, array['st michaels cemetery']),
  ('Astoria Park', 'Queens', 'park', 40.77807, -73.92332, 445, array['astoria park']),
  ('Long Island City-Hunters Point', 'Queens', 'neighborhood', 40.74285, -73.95445, 1091, array['long island city hunters point', 'long island city', 'hunters point']),
  ('Sunnyside', 'Queens', 'neighborhood', 40.73709, -73.93339, 1522, array['sunnyside']),
  ('Woodside', 'Queens', 'neighborhood', 40.74232, -73.90049, 1207, array['woodside']),
  ('Sunnyside Yards (South)', 'Queens', 'special', 40.74845, -73.92463, 1460, array['sunnyside yards south', 'sunnyside yards']),
  ('Calvary & Mount Zion Cemeteries', 'Queens', 'cemetery', 40.73414, -73.91153, 830, array['calvary and mount zion cemeteries']),
  ('Jackson Heights', 'Queens', 'neighborhood', 40.75737, -73.89012, 1273, array['jackson heights']),
  ('East Elmhurst', 'Queens', 'neighborhood', 40.76419, -73.87136, 1390, array['east elmhurst']),
  ('North Corona', 'Queens', 'neighborhood', 40.75538, -73.86070, 901, array['north corona']),
  ('Elmhurst', 'Queens', 'neighborhood', 40.73759, -73.88071, 1305, array['elmhurst']),
  ('Corona', 'Queens', 'neighborhood', 40.74238, -73.85703, 1020, array['corona']),
  ('Maspeth', 'Queens', 'neighborhood', 40.72281, -73.91755, 1968, array['maspeth']),
  ('Ridgewood', 'Queens', 'neighborhood', 40.70470, -73.90416, 1617, array['ridgewood']),
  ('Glendale', 'Queens', 'neighborhood', 40.70244, -73.87623, 1995, array['glendale']),
  ('Middle Village', 'Queens', 'neighborhood', 40.72044, -73.87975, 1347, array['middle village']),
  ('Mount Olivet & All Faiths Cemeteries', 'Queens', 'cemetery', 40.71741, -73.89398, 648, array['mount olivet and all faiths cemeteries']),
  ('Middle Village Cemetery', 'Queens', 'cemetery', 40.70941, -73.88416, 494, array['middle village cemetery']),
  ('St. John Cemetery', 'Queens', 'cemetery', 40.71524, -73.86572, 613, array['st john cemetery']),
  ('Highland Park-Cypress Hills Cemeteries (North)', 'Queens', 'cemetery', 40.69336, -73.88732, 1385, array['highland park cypress hills cemeteries north', 'highland park', 'cypress hills cemeteries north', 'cypress hills cemeteries', 'highland park cypress hills cemeteries']),
  ('Rego Park', 'Queens', 'neighborhood', 40.72615, -73.86416, 1358, array['rego park']),
  ('Forest Hills', 'Queens', 'neighborhood', 40.72041, -73.84421, 1813, array['forest hills']),
  ('College Point', 'Queens', 'neighborhood', 40.78666, -73.84323, 1965, array['college point']),
  ('Whitestone-Beechhurst', 'Queens', 'neighborhood', 40.79584, -73.80796, 1531, array['whitestone beechhurst', 'whitestone', 'beechhurst']),
  ('Bay Terrace-Clearview', 'Queens', 'neighborhood', 40.78227, -73.78535, 1555, array['bay terrace clearview', 'bay terrace', 'clearview']),
  ('Murray Hill-Broadway Flushing', 'Queens', 'neighborhood', 40.76991, -73.81303, 1734, array['murray hill broadway flushing', 'murray hill', 'broadway flushing']),
  ('East Flushing', 'Queens', 'neighborhood', 40.75074, -73.80373, 1247, array['east flushing']),
  ('Queensboro Hill', 'Queens', 'neighborhood', 40.74273, -73.81881, 1666, array['queensboro hill']),
  ('Flushing-Willets Point', 'Queens', 'neighborhood', 40.75953, -73.83362, 1372, array['flushing willets point', 'flushing', 'willets point']),
  ('Fort Totten', 'Queens', 'special', 40.79228, -73.77623, 579, array['fort totten']),
  ('Kissena Park', 'Queens', 'park', 40.74549, -73.80079, 834, array['kissena park']),
  ('Kew Gardens Hills', 'Queens', 'neighborhood', 40.72573, -73.81982, 1335, array['kew gardens hills']),
  ('Pomonok-Electchester-Hillcrest', 'Queens', 'neighborhood', 40.72879, -73.80584, 1276, array['pomonok electchester hillcrest', 'pomonok', 'electchester', 'hillcrest']),
  ('Fresh Meadows-Utopia', 'Queens', 'neighborhood', 40.73565, -73.78870, 1451, array['fresh meadows utopia', 'fresh meadows', 'utopia']),
  ('Jamaica Estates-Holliswood', 'Queens', 'neighborhood', 40.72080, -73.77734, 1624, array['jamaica estates holliswood', 'jamaica estates', 'holliswood']),
  ('Jamaica Hills-Briarwood', 'Queens', 'neighborhood', 40.71255, -73.80915, 1465, array['jamaica hills briarwood', 'jamaica hills', 'briarwood']),
  ('Mount Hebron & Cedar Grove Cemeteries', 'Queens', 'cemetery', 40.73860, -73.83029, 703, array['mount hebron and cedar grove cemeteries']),
  ('Cunningham Park', 'Queens', 'park', 40.73168, -73.76822, 1302, array['cunningham park']),
  ('Kew Gardens', 'Queens', 'neighborhood', 40.70827, -73.82963, 1120, array['kew gardens']),
  ('Richmond Hill', 'Queens', 'neighborhood', 40.69915, -73.82939, 1502, array['richmond hill']),
  ('South Richmond Hill', 'Queens', 'neighborhood', 40.69210, -73.82278, 1150, array['south richmond hill']),
  ('Ozone Park (North)', 'Queens', 'neighborhood', 40.68420, -73.85092, 1275, array['ozone park north', 'ozone park']),
  ('Woodhaven', 'Queens', 'neighborhood', 40.69113, -73.85700, 996, array['woodhaven']),
  ('South Ozone Park', 'Queens', 'neighborhood', 40.67543, -73.81484, 1634, array['south ozone park']),
  ('Ozone Park', 'Queens', 'neighborhood', 40.67538, -73.84760, 1260, array['ozone park']),
  ('Howard Beach-Lindenwood', 'Queens', 'neighborhood', 40.65770, -73.84630, 1545, array['howard beach lindenwood', 'howard beach', 'lindenwood']),
  ('Spring Creek Park', 'Queens', 'park', 40.65100, -73.85264, 1034, array['spring creek park']),
  ('Auburndale', 'Queens', 'neighborhood', 40.75332, -73.78642, 2099, array['auburndale']),
  ('Bayside', 'Queens', 'neighborhood', 40.76159, -73.76478, 1937, array['bayside']),
  ('Douglaston-Little Neck', 'Queens', 'neighborhood', 40.76880, -73.74681, 2208, array['douglaston little neck', 'douglaston', 'little neck']),
  ('Oakland Gardens-Hollis Hills', 'Queens', 'neighborhood', 40.73965, -73.75377, 1428, array['oakland gardens hollis hills', 'oakland gardens', 'hollis hills']),
  ('Alley Pond Park', 'Queens', 'park', 40.75626, -73.74657, 1616, array['alley pond park']),
  ('Jamaica', 'Queens', 'neighborhood', 40.70427, -73.79348, 2017, array['jamaica']),
  ('South Jamaica', 'Queens', 'neighborhood', 40.69531, -73.79274, 1544, array['south jamaica']),
  ('Baisley Park', 'Queens', 'neighborhood', 40.67769, -73.79165, 1517, array['baisley park']),
  ('Springfield Gardens (North)-Rochdale Village', 'Queens', 'neighborhood', 40.67469, -73.77120, 1388, array['springfield gardens north rochdale village', 'springfield gardens north', 'springfield gardens', 'rochdale village', 'springfield gardens rochdale village']),
  ('St. Albans', 'Queens', 'neighborhood', 40.69385, -73.76232, 1967, array['st albans']),
  ('Hollis', 'Queens', 'neighborhood', 40.71097, -73.76338, 1119, array['hollis']),
  ('Glen Oaks-Floral Park-New Hyde Park', 'Queens', 'neighborhood', 40.74748, -73.71654, 1804, array['glen oaks floral park new hyde park', 'glen oaks', 'floral park', 'new hyde park']),
  ('Bellerose', 'Queens', 'neighborhood', 40.73556, -73.72969, 1522, array['bellerose']),
  ('Queens Village', 'Queens', 'neighborhood', 40.71908, -73.74303, 1833, array['queens village']),
  ('Cambria Heights', 'Queens', 'neighborhood', 40.69489, -73.73678, 1123, array['cambria heights']),
  ('Laurelton', 'Queens', 'neighborhood', 40.67672, -73.74462, 1392, array['laurelton']),
  ('Springfield Gardens (South)-Brookville', 'Queens', 'neighborhood', 40.65994, -73.76799, 2674, array['springfield gardens south brookville', 'springfield gardens south', 'springfield gardens', 'brookville', 'springfield gardens brookville']),
  ('Rosedale', 'Queens', 'neighborhood', 40.64338, -73.74384, 2704, array['rosedale']),
  ('Montefiore Cemetery', 'Queens', 'cemetery', 40.68555, -73.74030, 675, array['montefiore cemetery']),
  ('Far Rockaway-Bayswater', 'Queens', 'neighborhood', 40.60233, -73.75815, 1520, array['far rockaway bayswater', 'far rockaway', 'bayswater']),
  ('Rockaway Beach-Arverne-Edgemere', 'Queens', 'neighborhood', 40.59481, -73.79529, 2335, array['rockaway beach arverne edgemere', 'rockaway beach', 'arverne', 'edgemere']),
  ('Breezy Point-Belle Harbor-Rockaway Park-Broad Channel', 'Queens', 'neighborhood', 40.58361, -73.85562, 4962, array['breezy point belle harbor rockaway park broad channel', 'breezy point', 'belle harbor', 'rockaway park', 'broad channel']),
  ('Rockaway Community Park', 'Queens', 'park', 40.60288, -73.78060, 765, array['rockaway community park']),
  ('LaGuardia Airport', 'Queens', 'airport', 40.77929, -73.87048, 1445, array['laguardia airport']),
  ('Flushing Meadows-Corona Park', 'Queens', 'park', 40.74661, -73.84532, 2762, array['flushing meadows corona park', 'flushing meadows', 'corona park', 'us open', 'billie jean king']),
  ('Forest Park', 'Queens', 'park', 40.70321, -73.85144, 1416, array['forest park']),
  ('John F. Kennedy International Airport', 'Queens', 'airport', 40.63784, -73.78002, 3602, array['john f kennedy international airport']),
  ('Jamaica Bay (East)', 'Queens', 'park', 40.61052, -73.82027, 3225, array['jamaica bay east', 'jamaica bay']),
  ('Jacob Riis Park-Fort Tilden-Breezy Point Tip', 'Queens', 'park', 40.56071, -73.88920, 3279, array['jacob riis park fort tilden breezy point tip', 'jacob riis park', 'fort tilden', 'breezy point tip']),
  ('St. George-New Brighton', 'Staten Island', 'neighborhood', 40.64259, -74.07855, 1299, array['st george new brighton', 'st george', 'new brighton']),
  ('Tompkinsville-Stapleton-Clifton-Fox Hills', 'Staten Island', 'neighborhood', 40.62583, -74.07814, 1387, array['tompkinsville stapleton clifton fox hills', 'tompkinsville', 'stapleton', 'clifton', 'fox hills']),
  ('Rosebank-Shore Acres-Park Hill', 'Staten Island', 'neighborhood', 40.61492, -74.07046, 1419, array['rosebank shore acres park hill', 'rosebank', 'shore acres', 'park hill']),
  ('West New Brighton-Silver Lake-Grymes Hill', 'Staten Island', 'neighborhood', 40.63133, -74.10424, 2030, array['west new brighton silver lake grymes hill', 'west new brighton', 'silver lake', 'grymes hill']),
  ('Westerleigh-Castleton Corners', 'Staten Island', 'neighborhood', 40.61631, -74.12757, 2353, array['westerleigh castleton corners', 'westerleigh', 'castleton corners']),
  ('Port Richmond', 'Staten Island', 'neighborhood', 40.63679, -74.12967, 1289, array['port richmond']),
  ('Mariner''s Harbor-Arlington-Graniteville', 'Staten Island', 'neighborhood', 40.64019, -74.17387, 2229, array['mariners harbor arlington graniteville', 'mariners harbor', 'arlington', 'graniteville']),
  ('Snug Harbor', 'Staten Island', 'park', 40.64378, -74.10347, 380, array['snug harbor']),
  ('Grasmere-Arrochar-South Beach-Dongan Hills', 'Staten Island', 'neighborhood', 40.58856, -74.07965, 1916, array['grasmere arrochar south beach dongan hills', 'grasmere', 'arrochar', 'south beach', 'dongan hills']),
  ('New Dorp-Midland Beach', 'Staten Island', 'neighborhood', 40.57184, -74.10025, 2053, array['new dorp midland beach', 'new dorp', 'midland beach']),
  ('Todt Hill-Emerson Hill-Lighthouse Hill-Manor Heights', 'Staten Island', 'neighborhood', 40.58949, -74.12775, 3329, array['todt hill emerson hill lighthouse hill manor heights', 'todt hill', 'emerson hill', 'lighthouse hill', 'manor heights']),
  ('New Springville-Willowbrook-Bulls Head-Travis', 'Staten Island', 'neighborhood', 40.60429, -74.19114, 3544, array['new springville willowbrook bulls head travis', 'new springville', 'willowbrook', 'bulls head', 'travis']),
  ('Freshkills Park (North)', 'Staten Island', 'park', 40.58130, -74.17800, 2325, array['freshkills park north', 'freshkills park']),
  ('Oakwood-Richmondtown', 'Staten Island', 'neighborhood', 40.56399, -74.12174, 1860, array['oakwood richmondtown', 'oakwood', 'richmondtown']),
  ('Great Kills-Eltingville', 'Staten Island', 'neighborhood', 40.54350, -74.14468, 2419, array['great kills eltingville', 'great kills', 'eltingville']),
  ('Arden Heights-Rossville', 'Staten Island', 'neighborhood', 40.55479, -74.19570, 2077, array['arden heights rossville', 'arden heights', 'rossville']),
  ('Annadale-Huguenot-Prince''s Bay-Woodrow', 'Staten Island', 'neighborhood', 40.52048, -74.19812, 2807, array['annadale huguenot princes bay woodrow', 'annadale', 'huguenot', 'princes bay', 'woodrow']),
  ('Tottenville-Charleston', 'Staten Island', 'neighborhood', 40.53018, -74.23727, 3462, array['tottenville charleston', 'tottenville', 'charleston']),
  ('Freshkills Park (South)', 'Staten Island', 'park', 40.56452, -74.20729, 1498, array['freshkills park south', 'freshkills park']),
  ('Fort Wadsworth', 'Staten Island', 'special', 40.60208, -74.05631, 780, array['fort wadsworth']),
  ('Hoffman & Swinburne Islands', 'Staten Island', 'park', 40.56834, -74.05122, 845, array['hoffman and swinburne islands']),
  ('Miller Field', 'Staten Island', 'park', 40.56959, -74.09476, 1010, array['miller field']),
  ('Great Kills Park', 'Staten Island', 'park', 40.54069, -74.12973, 1555, array['great kills park'])
) as v(name, borough, kind, lat, lng, r, aliases);

-- Courts for the map and list, filtered on the server. Up to 10 km around the coarsened
-- center, nearest first, at most p_limit rows (default 100, at most 300). Null or empty
-- filters mean "any". Surfaces match any listed surface; the app sends families expanded
-- (clay is clay and green_clay). p_indoor true includes winter bubbles, which are indoor
-- rows. p_open_today keeps courts that are open and in season today (New York date); the
-- catalog has no opening hours, so it cannot mean "open this minute". When nothing
-- matches inside the radius, the 3 nearest matches anywhere come back with
-- beyond_radius = true.
create function public.find_courts(
  lat double precision,
  lng double precision,
  radius_m double precision default 10000,
  p_surfaces public.court_surface[] default null,
  p_indoor boolean default null,
  p_lit boolean default null,
  p_access public.court_access[] default null,
  p_open_today boolean default false,
  p_limit integer default 100
)
returns table (
  id uuid,
  name text,
  latitude double precision,
  longitude double precision,
  court_count integer,
  surfaces public.court_surface[],
  indoor boolean,
  lit boolean,
  access public.court_access,
  status public.court_status,
  review_status public.review_status,
  in_season boolean,
  borough text,
  booking_url text,
  source_name text,
  source_url text,
  source_license text,
  distance_m double precision,
  season_open_md smallint,
  season_close_md smallint,
  beyond_radius boolean
)
-- jit off: these plans look costly to Postgres (trigram and distance functions over the
-- catalog) but run in milliseconds; compiling them first took 5 times longer than the query.
language sql stable security invoker set search_path = '' set jit = off
as $$
  with q as (
    select
      extensions.st_setsrid(extensions.st_makepoint(round(lng::numeric, 3)::float8, round(lat::numeric, 3)::float8), 4326)::extensions.geography as pt,
      least(greatest(coalesce(radius_m, 10000), 0), 10000) as r,
      least(greatest(coalesce(p_limit, 100), 1), 300) as lim,
      (now() at time zone 'America/New_York')::date as today
    where lat between -90 and 90 and lng between -180 and 180
  ),
  m as not materialized (
    -- Named columns only: clients may not read source_record.
    select c.id, c.name, c.location, c.court_count, c.surfaces, c.indoor, c.lit, c.access, c.status,
      c.review_status, c.borough, c.booking_url, c.source_name, c.source_url, c.source_license,
      c.season_open_md, c.season_close_md,
      public.court_in_season(c.season_open_md, c.season_close_md, q.today) as in_season_today
    from q cross join public.courts c
    where not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
      and (p_surfaces is null or cardinality(p_surfaces) = 0 or c.surfaces && p_surfaces)
      and (p_indoor is null or c.indoor = p_indoor)
      and (p_lit is null or c.lit = p_lit)
      and (p_access is null or cardinality(p_access) = 0 or c.access = any (p_access))
      and (not coalesce(p_open_today, false)
           or (c.status = 'open' and public.court_in_season(c.season_open_md, c.season_close_md, q.today)))
  ),
  near as (
    select m.*, extensions.st_distance(m.location, q.pt) as dist, false as beyond
    from q join m on extensions.st_dwithin(m.location, q.pt, q.r)
    order by dist, m.id
    limit (select lim from q)
  ),
  far as (
    select m.*, extensions.st_distance(m.location, q.pt) as dist, true as beyond
    from q cross join m
    where not exists (select 1 from near)
    order by m.location operator(extensions.<->) q.pt, m.id
    limit 3
  ),
  hits as (
    select * from near
    union all
    select * from far
  )
  select
    h.id, h.name,
    extensions.st_y(h.location::extensions.geometry) as latitude,
    extensions.st_x(h.location::extensions.geometry) as longitude,
    h.court_count, h.surfaces, h.indoor, h.lit, h.access, h.status, h.review_status,
    h.in_season_today, h.borough, h.booking_url, h.source_name, h.source_url, h.source_license,
    h.dist as distance_m, h.season_open_md, h.season_close_md, h.beyond
  from hits h
  order by h.beyond, h.dist, h.id
$$;

revoke all on function public.find_courts(double precision, double precision, double precision, public.court_surface[],
  boolean, boolean, public.court_access[], boolean, integer) from public;
grant execute on function public.find_courts(double precision, double precision, double precision, public.court_surface[],
  boolean, boolean, public.court_access[], boolean, integer) to anon, authenticated;

-- search_courts, replaced (first version: 20261219000000_search_courts.sql). Same call;
-- two more columns (season, matched place). Order of results:
--   1. the query is a whole word or phrase of the court's name ("park", "central park");
--   2. courts near a place whose name or alias equals the query ("park slope", "les",
--      "queens"), nearest to that place first: within its radius (at least 1.2 km), or
--      the 3 nearest when none is; for a borough, its courts. Several places with one
--      alias ("astoria", "upper west side") all count, the one nearest the point first;
--   3. other name matches: the query inside the name ("queensboro" for "queens"), or
--      every word in the name; "indoor" and "bubble" find indoor courts;
--   4. every word somewhere in name, borough and address, typo-tolerant name matches
--      (pg_trgm word similarity 0.6), and, when no place matched exactly, typo-tolerant
--      place matches (similarity 0.6, length within 3).
-- Within a group: nearest to the point (the app sends the coarsened map center, never
-- the player's position), then by name. At most 40 rows. Queries shorter than 2 or
-- longer than 60 characters return nothing. % and _ are literal.
drop function public.search_courts(text, double precision, double precision);

create function public.search_courts(p_query text, lat double precision default null, lng double precision default null)
returns table (
  id uuid,
  name text,
  latitude double precision,
  longitude double precision,
  court_count integer,
  surfaces public.court_surface[],
  indoor boolean,
  lit boolean,
  access public.court_access,
  status public.court_status,
  review_status public.review_status,
  in_season boolean,
  borough text,
  booking_url text,
  source_name text,
  source_url text,
  source_license text,
  distance_m double precision,
  season_open_md smallint,
  season_close_md smallint,
  place_name text
)
-- jit off: these plans look costly to Postgres (trigram and distance functions over the
-- catalog) but run in milliseconds; compiling them first took 5 times longer than the query.
language sql stable security invoker set search_path = '' set jit = off
as $$
  with q as (
    select
      lower(btrim(p_query)) as text,
      public.search_key(p_query) as key,
      array_remove(regexp_split_to_array(lower(btrim(p_query)), '\s+'), '') as words,
      case
        when lat between -90 and 90 and lng between -180 and 180
          then extensions.st_setsrid(extensions.st_makepoint(round(lng::numeric, 3)::float8, round(lat::numeric, 3)::float8), 4326)::extensions.geography
      end as pt
    where char_length(btrim(coalesce(p_query, ''))) between 2 and 60
  ),
  exact_places as (
    select n.*, true as exact
    from q join public.neighborhoods n on q.key <> '' and q.key = any (n.aliases)
  ),
  fuzzy_places as (
    select n.*, false as exact
    from q join public.neighborhoods n on char_length(q.key) >= 4
    where not exists (select 1 from exact_places)
      and exists (
        select 1 from unnest(n.aliases) a
        where abs(char_length(a) - char_length(q.key)) <= 3 and extensions.similarity(a, q.key) >= 0.6
      )
  ),
  places as (
    select p.*, row_number() over (
      order by extensions.st_distance(p.center, q.pt) nulls last, p.kind = 'borough', p.name
    ) as prank
    from (select * from exact_places union all select * from fuzzy_places) p cross join q
  ),
  place_courts as (
    select distinct on (k.id) k.id, p.name as place_name, p.exact, p.prank, k.dist
    from places p
    cross join lateral (
      select c.id, extensions.st_distance(c.location, p.center) as dist,
        row_number() over w as rn,
        first_value(extensions.st_distance(c.location, p.center)) over w as nearest
      from public.courts c
      where not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
        and (p.kind <> 'borough' or p.borough = coalesce(
          nullif(initcap(regexp_replace(btrim(c.borough), '^the\s+', '', 'i')), ''),
          (select n2.borough from public.neighborhoods n2 where n2.kind <> 'borough'
            order by n2.center operator(extensions.<->) c.location limit 1)))
      window w as (order by c.location operator(extensions.<->) p.center)
      order by c.location operator(extensions.<->) p.center
      limit 40
    ) k
    -- A borough: its courts, nearest its center first. A smaller place: courts within its
    -- radius (at least 1.2 km), or, when it has none, the 3 nearest.
    where p.prank <= 5
      and (p.kind = 'borough' or k.dist <= greatest(p.radius_m, 1200)
           or (k.rn <= 3 and k.nearest > greatest(p.radius_m, 1200)))
    order by k.id, p.prank, k.dist
  ),
  -- name_key is search_key(c.name) written out: a function with a pinned search_path is
  -- never inlined, and calling it once per court made the search about 5 times slower.
  named as (
    select c.id, c.name, c.borough, c.address, c.indoor,
      btrim(regexp_replace(replace(regexp_replace(lower(c.name), '[''’]', '', 'g'), '&', ' and '), '[^a-z0-9]+', ' ', 'g')) as name_key
    from public.courts c
    where not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
  ),
  name_courts as (
    select c.id,
      case
        when q.key <> '' and (' ' || c.name_key || ' ') like ('% ' || q.key || ' %') then 1
        when strpos(lower(c.name), q.text) > 0
          or not exists (select 1 from unnest(q.words) w where strpos(lower(c.name), w) = 0)
          or (c.indoor and q.key in ('indoor', 'indoors', 'bubble', 'bubbles', 'indoor tennis', 'indoor courts')) then 3
        else 4
      end as tier
    from q join named c on (
      not exists (
        select 1 from unnest(q.words) w
        where strpos(lower(c.name || ' ' || coalesce(c.borough, '') || ' ' || coalesce(c.address, '')), w) = 0
      )
      or (char_length(q.key) >= 4 and extensions.word_similarity(q.key, c.name_key) >= 0.6)
      or (c.indoor and q.key in ('indoor', 'indoors', 'bubble', 'bubbles', 'indoor tennis', 'indoor courts'))
    )
  ),
  hits as (
    select n.id, n.tier, null::text as place_name, null::bigint as prank, null::double precision as pdist
    from name_courts n
    union all
    select pc.id, case when pc.exact then 2 else 4 end, pc.place_name, pc.prank, pc.dist
    from place_courts pc
  ),
  best as (
    select distinct on (h.id) h.*
    from hits h
    order by h.id, h.tier, h.pdist nulls last
  )
  select
    c.id, c.name,
    extensions.st_y(c.location::extensions.geometry) as latitude,
    extensions.st_x(c.location::extensions.geometry) as longitude,
    c.court_count, c.surfaces, c.indoor, c.lit, c.access, c.status, c.review_status,
    public.court_in_season(c.season_open_md, c.season_close_md, (now() at time zone 'America/New_York')::date),
    c.borough, c.booking_url, c.source_name, c.source_url, c.source_license,
    case when q.pt is not null then extensions.st_distance(c.location, q.pt) end as distance_m,
    c.season_open_md, c.season_close_md, b.place_name
  from best b
  join public.courts c on c.id = b.id
  cross join q
  where not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
  order by
    b.tier,
    b.prank nulls last,
    b.pdist nulls last,
    case when q.pt is not null then extensions.st_distance(c.location, q.pt) end nulls last,
    c.name, c.id
  limit 40
$$;

revoke all on function public.search_courts(text, double precision, double precision) from public;
grant execute on function public.search_courts(text, double precision, double precision) to anon, authenticated;
