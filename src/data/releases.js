'use strict';
/**
 * Every update of the site, newest first. The /updates page, the pop-up and the
 * version number in the header all read this list, so announcing an update is
 * one step: add an entry at the top and deploy.
 *
 *   id       never reuse or change it: browsers remember the ids they dismissed
 *   version  null for updates that had no number
 *   date     YYYY-MM-DD, the day it went live
 *   popup    only the newest entry's is shown, once per browser. Leave it out for
 *            small fixes: nobody gets interrupted and the page still lists them
 *   go       button that opens the radar there: earth, iss, sun or saturn
 */
const RELEASES = [
  {
    id: '4.1',
    version: '4.1',
    date: '2026-12-26',
    title: "A live Earth, a real Sun, and Saturn's rings down to the ice",
    summary: 'Earth now shows what is happening on it. The Sun has the sunspots of the day. And you can zoom into the rings of Saturn until you see what they are made of.',
    image: { src: '/assets/updates/4-1-station.jpg', alt: 'The International Space Station over a cloudy ocean, drawn by NEO Radar' },
    popup: {
      points: [
        ['Earth, live', 'Satellite clouds, weather, lightning, aurora and 17,000 satellites. The Space Station is where it really is.'],
        ['A real Sun', "The day's sunspots, from NOAA, on a surface you can fly down to."],
        ["Saturn's rings", 'Measured by Cassini. Zoom in until you reach the ice.'],
      ],
      cta: 'See the live Earth',
      go: 'earth',
    },
    groups: [
      {
        title: 'Earth',
        go: 'earth', goLabel: 'Open the live Earth',
        image: { src: '/assets/updates/4-1-earth.jpg', alt: 'South America at dusk under real clouds, with the city lights of Brazil coming on' },
        items: [
          'Clouds come from weather satellites every hour, and the wind carries them to the current minute.',
          'Click the globe for the weather at that point, or turn on the layers for temperature, rain and wind.',
          'Lightning appears where it struck, about two minutes later. The aurora, earthquakes, cyclones, volcanoes and fires are live too.',
          'More than 17,000 active satellites, each on its own orbit. Double-click one to ride along.',
          'Press I to fly to the Space Station. It uses the 3D model from NASA, with the solar arrays turned to the Sun.',
        ],
      },
      {
        title: 'Sun',
        go: 'sun', goLabel: 'Fly to the Sun',
        image: { src: '/assets/updates/4-1-sun.jpg', alt: 'The Sun with small sunspot groups and its corona' },
        items: [
          'The flat picture is gone. The surface, the darker edge, the corona and the prominences are computed for every pixel.',
          'Sunspots are the ones NOAA observed in the last 30 days, at their real place and size.',
          'You can focus on the Sun now, and get as close as 8,300 km.',
          'Light shafts appear when a planet covers it.',
        ],
      },
      {
        title: 'Saturn',
        go: 'saturn', goLabel: 'Fly to Saturn',
        image: { src: '/assets/updates/4-1-rings.jpg', alt: "Blocks of ice inside Saturn's rings, with the planet behind" },
        items: [
          'The rings are drawn from measurements by the Cassini probe, one for every kilometer.',
          'Press R, or point at the rings and scroll, to go from the whole planet to 3 meters from the ice.',
        ],
      },
      {
        title: 'Finding one asteroid among 41,812',
        items: [
          'Press Z and drag a box over the cloud. The camera flies there and lists every asteroid inside. Suggested by Millennium Twain.',
          'Zoom now follows the pointer exactly.',
        ],
      },
      {
        title: 'Fixed',
        items: [
          'The globe was 0.09 degrees behind the real rotation, 10 km at the equator.',
          "The gap where the moon Pan orbits was 3,300 km off in Saturn's rings.",
        ],
      },
      {
        title: 'What is not live',
        items: [
          'The ground is a 2004 map tinted to the month, and the city lights are from 2016.',
          'Lightning is missing over Europe, Africa and Asia, where the data is not open.',
          'The finest detail of the clouds, each grain of the Sun and each block of ice are drawn, not observed.',
        ],
      },
    ],
  },
  {
    id: '4.0',
    version: '4.0',
    date: '2026-12-16',
    title: 'A mirror of the real sky',
    summary: 'Positions stopped being approximate. The asteroids, comets, planets and moons are where they really are, and the results are checked against NASA.',
    groups: [
      {
        items: [
          "47 asteroids and 5 comets computed with the gravity of the Sun, the planets, the Moon and Pluto. Over ten close passes, the worst difference from JPL's own numbers is 993 km.",
          'Planets and moons at their real positions and tilts, under a sky of 5,044 real stars.',
          'Magnetic fields computed from published models, with the solar wind measured near Earth. Press M on a planet.',
          'Comets wake up as they approach the Sun, each at its own measured activity.',
          "Every asteroid's page got its real approach table, impact energy and size.",
        ],
      },
    ],
  },
  {
    id: '2026-11',
    version: null,
    date: '2026-11-11',
    title: 'Fly the ship',
    summary: 'A ship to pilot through the solar system, and more places to take it.',
    groups: [
      {
        items: [
          'Press P to fly, by hand or on autopilot.',
          'Magnetic fields around the planets, in focus mode.',
          '17 more moons and 7 dwarf planets beyond Neptune.',
          'New comet tails, and a loading screen that shows real progress.',
        ],
      },
    ],
  },
  {
    id: '2026-07',
    version: null,
    date: '2026-07-21',
    title: 'The solar system in 3D',
    summary: 'The flat map became a space you can move through.',
    groups: [
      {
        items: [
          'A free camera: drag to orbit, scroll to zoom, focus on any object.',
          '1,585 shape models of asteroids, moons and comets, from NASA and the community.',
          '20 moons, dwarf planets and comets with tails.',
          'The radar works on phones, full screen.',
        ],
      },
    ],
  },
  {
    id: '3.0',
    version: '3.0',
    date: '2026-06-04',
    title: '41,812 asteroids',
    summary: 'The Minor Planet Center catalog of near-Earth asteroids joined the map.',
    groups: [
      {
        items: [
          'Every one of them at its computed position, colored by type of orbit.',
          'Click any of them for a full report: size, impact energy and how close it gets to us.',
        ],
      },
    ],
  },
  {
    id: '2.0',
    version: '2.0',
    date: '2026-06-03',
    title: 'All eight planets',
    summary: null,
    groups: [
      {
        items: [
          'Uranus and Neptune joined, with the orbits of all eight planets.',
          'A list of the next planetary alignments.',
          'Drag to move the map, and hover a planet for its distance and speed.',
        ],
      },
    ],
  },
  {
    id: '1.0',
    version: '1.0',
    date: '2026-05-27',
    title: 'NEO Radar goes live',
    summary: 'The first version, with 47 asteroids.',
    groups: [],
  },
];

module.exports = { RELEASES, latest: RELEASES[0], version: RELEASES.find((r) => r.version).version };
