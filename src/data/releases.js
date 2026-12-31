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
 *   go       button that opens the radar there: earth, iss, sun, saturn, moon,
 *            earthrise, apollo11, apollo17, io, titan, events (the panel), apophis (its
 *            pass of 2029 on the map), apophis2029 (the same, riding on it), bennu,
 *            ryugu, itokawa, eros, wind, heliosphere, voyager1, voyager2, nightingale, otohime, himeros (places on them) or
 *            keys (the list of shortcuts)
 */
const RELEASES = [
  {
    id: '4.5',
    version: '4.5',
    date: '2026-12-27',
    title: 'The real solar wind, all the way to where it ends',
    summary: 'The gas the Sun blows at us, as spacecraft measured it, minute by minute today and for any date since 1963. Zoom out and you see where it ends, with the Voyagers already on the other side.',
    image: { src: '/assets/updates/4-5-heliosphere.jpg', alt: 'The heliosphere seen from the side: a blue sphere inside a long pink bubble, with the paths of the two Voyagers going out of it' },
    popup: {
      points: [
        ['Wind measured now', 'Speed and density from the spacecraft on watch, 1.5 million km ahead of the Earth.'],
        ['Out to the edge', 'The bubble the wind blows between the stars, and the five probes in 3D where they are today. Fly up to them, or look at us from there.'],
        ['A new sidebar', 'The planets and the Moon on the side, everything else behind the three dots.'],
      ],
      cta: 'See where the wind ends',
      go: 'heliosphere',
    },
    groups: [
      {
        title: 'Solar wind',
        go: 'wind', goLabel: 'See the wind of today',
        image: { src: '/assets/updates/4-5-wind.jpg', alt: 'Blue spirals of solar wind around the Sun, with the orbits of the planets' },
        items: [
          'Brighter means denser, whiter means faster. What passed the Earth is carried along the spiral to the other side of the Sun and out to the edge.',
          'Move the clock and you get the wind measured on that date, since November 1963. Between measurements the panel says where the number comes from.',
          'The pink sheet is where the magnetic field of the Sun changes direction, from maps of the Sun made since 1976. In quiet years it is almost flat, in active years it stands up.',
          'The magnetic field of the Earth now feels the wind of the date you are on. Try the storm of 11 May 2024.',
        ],
      },
      {
        title: 'Heliosphere',
        go: 'voyager1', goLabel: 'Go to Voyager 1',
        image: { src: '/assets/updates/4-5-voyager.jpg', alt: 'Voyager 1 up close, with its dish toward the Sun and the blue and pink edges of the heliosphere behind it' },
        items: [
          'The blue sphere is where the wind slows down all at once. The pink surface is where it ends and the gas between the stars begins. Both pass where the Voyagers crossed them.',
          'Voyager 1 and 2, Pioneer 10 and 11 and New Horizons on their real paths, for any date. Click one and you go from hundreds of billions of kilometers to a few meters from it.',
          'They are the 3D models of NASA, at their real size, with the dish pointing at the Earth. On the map they are drawn far bigger, or nobody would see them.',
          'The view from there: the Solar System as it looks from the probe at this moment, with the Earth a dot next to the Sun. Voyager 1 also takes you to 14 February 1990, the day of the Pale Blue Dot.',
          'The shape is a model made to match those crossings. Nobody has measured the tail beyond 350 AU, so it fades there.',
        ],
      },
      {
        title: 'A new sidebar',
        items: ['The eight planets and the Moon stay on the side. The three dots under them open 21 more places: the Sun, the Space Station, the wind, moons, dwarf planets, asteroids and probes.'],
      },
      {
        title: 'Sky and comets',
        items: [
          'The background is the real sky: 61,293 stars with their real brightness and color, in front of the Milky Way mapped by the Gaia satellite. The planets stand in front of the right stars.',
          'Comets are at their real size, from a tail of millions of kilometers down to a nucleus a few kilometers wide. Two tails, as in the sky: yellowish dust that curves, blue gas that does not.',
          'Most of the time a comet is too far from the Sun to have a tail. The panel takes you to the date when it has one.',
          'Small moons are at their real size too. Phobos used to be drawn 37 times too big.',
        ],
      },
      {
        title: 'Eclipses, here and out there',
        items: [
          "A solar eclipse now shows the outline of the Moon's shadow on the globe, and the Sun as it looks from the middle of it. Move the mouse over the Earth to see how much light each place loses.",
          'The moons cast their shadows on Jupiter, Saturn and Mars, and go dark when they cross the shadow of their planet. The panel tells you when the next one is and takes you there.',
          "Jupiter's clouds no longer burn to white.",
        ],
      },
      {
        title: 'Fixed',
        items: [
          'The live wind around the Earth had stopped: NOAA moved its data to another address. It is back, and the panel names the spacecraft that measured it.',
          'The Earth was black on some graphics cards.',
          'The radar opens faster: 8 MB to download instead of 82, and it no longer freezes while it gets ready.',
          'The map runs several times smoother, with the same 41,812 asteroids.',
        ],
      },
    ],
  },
  {
    id: '4.4',
    version: '4.4',
    date: '2026-12-27',
    title: 'Down to the stones of real asteroids',
    summary: 'Five asteroids now have their real shape, and you can go down until the stones fill the screen. One of them is Apophis: ride it on 13 April 2029 and watch the Earth go by.',
    image: { src: '/assets/updates/4-4-bennu.jpg', alt: 'The ground of the asteroid Bennu from 100 meters up, covered in boulders with long shadows' },
    popup: {
      points: [
        ['Real ground', 'Bennu and Ryugu with the photographs of the probes that went there, Itokawa and Eros with the shape they measured.'],
        ['Ride Apophis', 'See the Earth grow and pass by on 13 April 2029.'],
        ['Moons with the right face', 'All 19 had the wrong picture on them. Now each one has its real map.'],
      ],
      cta: 'Ride Apophis past the Earth',
      go: 'apophis2029',
    },
    groups: [
      {
        title: 'Asteroids up close',
        go: 'bennu', goLabel: 'Go to Bennu',
        image: { src: '/assets/updates/4-4-asteroids.jpg', alt: 'Ryugu, Itokawa and Eros: the whole asteroid above, its ground below' },
        items: [
          'Bennu: measured by the laser of OSIRIS-REx and covered with its photographs. Go to Nightingale, where it picked up a piece of the asteroid.',
          'Ryugu: shape and photographs by Hayabusa2, with the spot where it fired a copper ball at the ground.',
          'Itokawa and Eros: the shape the probes measured. There is no photo map of these two, so the color and the small stones are drawn.',
          'Each one is turned the way it is right now. If it is night where you want to go, the clock moves to the next morning.',
          'Click the ground for the name of the place and how high the Sun is there. There are 107 official names.',
        ],
      },
      {
        title: 'Apophis on 13 April 2029',
        go: 'apophis2029', goLabel: 'Ride Apophis past the Earth',
        image: { src: '/assets/updates/4-4-apophis.jpg', alt: 'The Earth, half lit, over the gray ground of Apophis during its pass of 2029' },
        items: [
          'Ride it: the Earth grows until it is 37 times wider than the Moon in our sky, then falls behind.',
          'From outside, a dashed line shows where it would go without our gravity.',
          'Share your location and the panel says where to look that night and how bright it will be.',
          'No probe has been there yet: the shape comes from radar and the ground is an illustration.',
        ],
      },
      {
        title: 'The moons',
        go: 'io', goLabel: 'Go to Io',
        image: { src: '/assets/updates/4-4-moons.jpg', alt: 'Io, Europa, Ganymede, Titan, Iapetus, Triton, Enceladus and Miranda with their real maps' },
        items: [
          'All 19 had a picture of the whole disc wrapped around the ball, which left a hole at the pole. Now each one has its real map and a round edge.',
          'They are drawn at their real size and keep the right side turned to their planet, as the Moon does with us.',
          'Titan has its haze. The ground under it is the one Cassini saw in infrared.',
          'Voyager 2 photographed only part of Triton and of the moons of Uranus. The rest is filled in smooth, and the page says so.',
        ],
      },
    ],
  },
  {
    id: '4.3',
    version: '4.3',
    date: '2026-12-27',
    title: 'A new radar, with time in your hands',
    summary: 'The sky now fills the screen and the menus got out of the way. At the bottom there is a ruler of days: drag it and the whole Solar System goes with you.',
    image: { src: '/assets/updates/4-3-map.jpg', alt: 'The new radar: the sky across the whole screen, places on the left and a ruler of days at the bottom' },
    popup: {
      points: [
        ['Drag time', 'Pull the ruler at the bottom to go to any day. Eclipses, meteor showers and close passes are marked on it.'],
        ['Places in one click', 'The Sun, the Earth, the Moon, Saturn or the Space Station, on the left.'],
        ['Only the sky', 'Press H to hide everything. Press ? for all the shortcuts.'],
      ],
      cta: 'Go to 13 April 2029',
      go: 'apophis',
    },
    groups: [
      {
        title: 'Time',
        go: 'apophis', goLabel: 'Go to the day Apophis passes',
        image: { src: '/assets/updates/4-3-eclipse.jpg', alt: 'During an eclipse the ruler shows how much of the Sun is covered, hour by hour' },
        items: [
          'Drag the ruler, scroll on it to see more or fewer days, or click the date to go to any day.',
          'During an eclipse it opens into hours and draws how much of the Sun is covered where you are.',
          'Standing on the Moon, it shows when the Sun rises and sets on that spot.',
          'The clock runs from real time up to a year per second.',
        ],
      },
      {
        title: 'The screen',
        go: 'keys', goLabel: 'See the shortcuts',
        image: { src: '/assets/updates/4-3-phone.jpg', alt: 'The new radar on a phone: the map, the Moon and an eclipse' },
        items: [
          'The map lights up only the orbit of the asteroid you picked. The other 46 come back in What to show.',
          'Names on the map no longer cover each other.',
          'Texts are written in sentences, and distances come in kilometers and compared with the Moon.',
          'Search opens with one key and finds planets, moons, asteroids, comets and satellites.',
          'H hides the whole interface for clean pictures and videos.',
          'On the phone everything is within reach of your thumb.',
        ],
      },
    ],
  },
  {
    id: '4.2',
    version: '4.2',
    date: '2026-12-27',
    title: 'The real Moon, and everything about to happen in the sky',
    summary: "Go down to the Moon and stand next to what Apollo left there. And see the next eclipse, meteor shower or asteroid before it happens, with the clock running.",
    image: { src: '/assets/updates/4-2-moon.jpg', alt: 'Crater Tycho with its central peak and the shadow of its wall, drawn by NEO Radar' },
    popup: {
      points: [
        ['The Moon, up close', 'Real relief measured by laser. The shadows are where the Sun puts them right now.'],
        ['Apollo sites', 'The six landing places, with the photographs taken from orbit.'],
        ['Live events', 'Eclipses, meteor showers, asteroids and planets, with a countdown. Pick one and watch it.'],
      ],
      cta: 'See the live events',
      go: 'events',
    },
    groups: [
      {
        title: 'Live events',
        go: 'events', goLabel: 'Open the events',
        image: { src: '/assets/updates/4-2-eclipse.jpg', alt: "The Moon's shadow over South America during the eclipse of 6 February 2027" },
        items: [
          'A button on the radar counts down to the next big event. It opens the list for the coming year.',
          "Solar eclipses cross the globe with the Moon's shadow in its real place. Turn on your location to see how much of the Sun you lose, and when.",
          'Lunar eclipses turn the Moon red. The next total one is on 31 December 2028.',
          'Meteor showers show the stream of dust the Earth is crossing. On any day you can see the shooting stars that cameras recorded in the last 24 hours, each in its real place.',
          "Asteroids passing close come from NASA's list, each on its exact path.",
          'Every event has a link you can share.',
        ],
      },
      {
        title: 'Moon',
        go: 'moon', goLabel: 'Fly to the Moon',
        image: { src: '/assets/updates/4-2-earthrise.jpg', alt: 'The live Earth over the horizon of the Moon' },
        items: [
          "Mountains and craters come from the laser of NASA's LRO probe, one height every 59 meters.",
          'Double-click the ground to go down there. Click it once for the name of the place, its height and where the Sun is.',
          'On the night side, the light you see is the one the Earth reflects.',
          'Earthrise flies you over the horizon, at the height of Apollo 8, with the live Earth coming up.',
        ],
      },
      {
        title: 'Apollo',
        go: 'apollo11', goLabel: 'Go to Apollo 11',
        image: { src: '/assets/updates/4-2-apollo.jpg', alt: 'The lower half of the Apollo 11 lunar module on the surface' },
        items: [
          'The six landing sites use photographs from LRO, so the trails the astronauts left are real.',
          'The lower half of each lunar module is still there. It is a 3D model on the spot where it stands.',
        ],
      },
    ],
  },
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
