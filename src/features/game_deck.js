// First option is correct in the deck; the panel shuffles options for every round.
const trivia = {
  music: [
    [["How many keys are on a standard piano?", "Berapa jumlah tuts piano standar?"], "88", "76", "92", "84"],
    [
      ["Which marking means gradually louder?", "Istilah mana berarti makin keras?"],
      "Crescendo",
      "Adagio",
      "Fermata",
      "Staccato"
    ],
    [
      ["Which instrument has six strings in standard tuning?", "Alat musik mana biasanya memiliki enam senar?"],
      ["Guitar", "Gitar"],
      ["Violin", "Biola"],
      "Cello",
      "Ukulele"
    ],
    [["How many semitones are in an octave?", "Ada berapa semiton dalam satu oktaf?"], "12", "8", "7", "10"],
    [
      ["What does BPM measure?", "Apa yang diukur BPM?"],
      ["Tempo", "Tempo"],
      ["Volume", "Volume"],
      ["Pitch", "Nada"],
      ["Duration", "Durasi"]
    ]
  ],
  science: [
    [
      ["Which planet has the shortest year?", "Planet mana yang memiliki tahun terpendek?"],
      ["Mercury", "Merkurius"],
      "Mars",
      "Venus",
      "Saturn"
    ],
    [
      ["Which element has the chemical symbol Ag?", "Unsur apa yang memiliki simbol Ag?"],
      ["Silver", "Perak"],
      ["Gold", "Emas"],
      ["Iron", "Besi"],
      ["Argon", "Argon"]
    ],
    [
      [
        "Which layer protects us from much of the Sun’s ultraviolet light?",
        "Lapisan apa yang melindungi kita dari banyak sinar ultraviolet Matahari?"
      ],
      ["Ozone", "Ozon"],
      ["Mantle", "Mantel"],
      ["Crust", "Kerak"],
      ["Core", "Inti"]
    ],
    [["Which is a unit of electrical resistance?", "Apa satuan hambatan listrik?"], "Ohm", "Watt", "Volt", "Ampere"],
    [
      ["Which travels fastest in a vacuum?", "Apa yang bergerak paling cepat di ruang hampa?"],
      ["Light", "Cahaya"],
      ["A rocket", "Roket"],
      ["A meteor", "Meteor"],
      ["A comet", "Komet"]
    ]
  ],
  geography: [
    [
      ["Which ocean is the largest?", "Samudra mana yang paling luas?"],
      ["Pacific", "Pasifik"],
      ["Atlantic", "Atlantik"],
      ["Indian", "Hindia"],
      ["Arctic", "Arktik"]
    ],
    [
      ["Which city stands on two continents?", "Kota mana yang terletak di dua benua?"],
      "Istanbul",
      "Lisbon",
      "Paris",
      "Seoul"
    ],
    [
      ["Which country contains Kyoto?", "Kyoto berada di negara mana?"],
      ["Japan", "Jepang"],
      ["China", "Tiongkok"],
      ["Thailand", "Thailand"],
      ["South Korea", "Korea Selatan"]
    ],
    [["What is the capital of Australia?", "Apa ibu kota Australia?"], "Canberra", "Sydney", "Melbourne", "Perth"],
    [["Which river runs through Paris?", "Sungai mana yang mengalir melalui Paris?"], "Seine", "Rhine", "Danube", "Thames"]
  ]
};
const dilemmas = [
  [
    ["Live above a bakery", "Tinggal di atas toko roti"],
    ["Live above a record shop", "Tinggal di atas toko rekaman"]
  ],
  [
    ["Keep every sunrise", "Melihat setiap matahari terbit"],
    ["Catch every sunset", "Melihat setiap matahari terbenam"]
  ],
  [
    ["Speak every language", "Bisa semua bahasa"],
    ["Play every instrument", "Bisa semua alat musik"]
  ],
  [
    ["Have a tiny home by the sea", "Rumah mungil di tepi laut"],
    ["Have a cabin in the mountains", "Kabin di pegunungan"]
  ],
  [
    ["Travel by night train", "Naik kereta malam"],
    ["Take a sunrise ferry", "Naik feri saat fajar"]
  ],
  [
    ["Host a midnight radio show", "Menjadi penyiar radio malam"],
    ["Run a late-night café", "Mengelola kafe malam"]
  ]
];
module.exports = { trivia, dilemmas };
