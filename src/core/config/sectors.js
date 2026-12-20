// Sector / industry baskets for the "Top movers" widget. Yahoo-style tickers (US, Nordic and other
// global listings); every symbol was checked against Yahoo. Only the ACTIVE sector is fetched, so
// adding sectors or tickers here costs nothing until someone opens it.
//
// Entries are [ticker, display name].

const WATCHLIST_SECTOR = { id: 'watchlist', label: 'My watchlist', tickers: null } // filled from Settings + holdings

const SECTORS = [
  { id: 'chips', label: 'Chips', tickers: [['NVDA', 'Nvidia'], ['AMD', 'AMD'], ['MU', 'Micron'], ['AVGO', 'Broadcom'], ['TSM', 'TSMC'], ['ASML', 'ASML'], ['INTC', 'Intel'], ['QCOM', 'Qualcomm'], ['ARM', 'Arm'], ['MRVL', 'Marvell'], ['AMAT', 'Applied Materials'], ['LRCX', 'Lam Research']] },
  { id: 'ai', label: 'AI & data centers', tickers: [['CRWV', 'CoreWeave'], ['DELL', 'Dell'], ['SMCI', 'Super Micro'], ['VRT', 'Vertiv'], ['ANET', 'Arista'], ['IREN', 'IREN'], ['NBIS', 'Nebius'], ['CLS', 'Celestica'], ['APLD', 'Applied Digital'], ['CEG', 'Constellation Energy']] },
  { id: 'software', label: 'Software', tickers: [['MSFT', 'Microsoft'], ['ORCL', 'Oracle'], ['CRM', 'Salesforce'], ['ADBE', 'Adobe'], ['NOW', 'ServiceNow'], ['PLTR', 'Palantir'], ['INTU', 'Intuit'], ['PANW', 'Palo Alto'], ['CRWD', 'CrowdStrike'], ['SNOW', 'Snowflake'], ['SAP', 'SAP'], ['DDOG', 'Datadog']] },
  { id: 'healthcare', label: 'Healthcare', tickers: [['LLY', 'Eli Lilly'], ['NOVO-B.CO', 'Novo Nordisk'], ['JNJ', 'Johnson & Johnson'], ['UNH', 'UnitedHealth'], ['ABBV', 'AbbVie'], ['MRK', 'Merck'], ['PFE', 'Pfizer'], ['AMGN', 'Amgen'], ['ISRG', 'Intuitive Surgical'], ['GMAB.CO', 'Genmab'], ['AZN.L', 'AstraZeneca']] },
  { id: 'minerals', label: 'Minerals & mining', tickers: [['FCX', 'Freeport-McMoRan'], ['NEM', 'Newmont'], ['RIO', 'Rio Tinto'], ['BHP', 'BHP'], ['SCCO', 'Southern Copper'], ['MP', 'MP Materials'], ['ALB', 'Albemarle'], ['VALE', 'Vale'], ['AEM', 'Agnico Eagle'], ['CCJ', 'Cameco'], ['LAC', 'Lithium Americas'], ['GLEN.L', 'Glencore']] },
  { id: 'consumer', label: 'Consumer', tickers: [['AMZN', 'Amazon'], ['WMT', 'Walmart'], ['COST', 'Costco'], ['MCD', "McDonald's"], ['NKE', 'Nike'], ['SBUX', 'Starbucks'], ['HD', 'Home Depot'], ['PG', 'Procter & Gamble'], ['KO', 'Coca-Cola'], ['PEP', 'PepsiCo'], ['MC.PA', 'LVMH'], ['CARL-B.CO', 'Carlsberg'], ['NESN.SW', 'Nestlé']] },
  { id: 'energy', label: 'Energy', tickers: [['XOM', 'ExxonMobil'], ['CVX', 'Chevron'], ['SHEL', 'Shell'], ['COP', 'ConocoPhillips'], ['TTE.PA', 'TotalEnergies'], ['EQNR', 'Equinor'], ['BP', 'BP'], ['SLB', 'Schlumberger'], ['OXY', 'Occidental'], ['EOG', 'EOG Resources'], ['ENB', 'Enbridge'], ['PSX', 'Phillips 66']] },
  { id: 'defense', label: 'Defense', tickers: [['LMT', 'Lockheed Martin'], ['RTX', 'RTX'], ['NOC', 'Northrop Grumman'], ['GD', 'General Dynamics'], ['BA', 'Boeing'], ['RHM.DE', 'Rheinmetall'], ['BA.L', 'BAE Systems'], ['KTOS', 'Kratos'], ['HII', 'Huntington Ingalls'], ['LHX', 'L3Harris'], ['SAAB-B.ST', 'Saab'], ['AVAV', 'AeroVironment']] },
  { id: 'finance', label: 'Finance', tickers: [['JPM', 'JPMorgan'], ['BAC', 'Bank of America'], ['GS', 'Goldman Sachs'], ['MS', 'Morgan Stanley'], ['V', 'Visa'], ['MA', 'Mastercard'], ['BRK-B', 'Berkshire Hathaway'], ['DANSKE.CO', 'Danske Bank'], ['HSBC', 'HSBC'], ['WFC', 'Wells Fargo'], ['C', 'Citigroup'], ['BLK', 'BlackRock'], ['AXP', 'American Express']] },
  { id: 'cleantech', label: 'Clean tech', tickers: [['ENPH', 'Enphase'], ['FSLR', 'First Solar'], ['NEE', 'NextEra Energy'], ['VWS.CO', 'Vestas'], ['ORSTED.CO', 'Ørsted'], ['PLUG', 'Plug Power'], ['BE', 'Bloom Energy'], ['SEDG', 'SolarEdge'], ['RUN', 'Sunrun'], ['BEP', 'Brookfield Renewable']] },
  { id: 'realestate', label: 'Real estate', tickers: [['PLD', 'Prologis'], ['AMT', 'American Tower'], ['EQIX', 'Equinix'], ['O', 'Realty Income'], ['SPG', 'Simon Property'], ['WELL', 'Welltower'], ['PSA', 'Public Storage'], ['DLR', 'Digital Realty'], ['CCI', 'Crown Castle'], ['VICI', 'VICI Properties']] },
  { id: 'autos', label: 'Autos & EV', tickers: [['TSLA', 'Tesla'], ['RIVN', 'Rivian'], ['F', 'Ford'], ['GM', 'General Motors'], ['TM', 'Toyota'], ['VOW3.DE', 'Volkswagen'], ['BMW.DE', 'BMW'], ['STLA', 'Stellantis'], ['NIO', 'NIO'], ['LI', 'Li Auto']] },
  { id: 'media', label: 'Media & telecom', tickers: [['NFLX', 'Netflix'], ['DIS', 'Disney'], ['GOOGL', 'Alphabet'], ['META', 'Meta'], ['T', 'AT&T'], ['VZ', 'Verizon'], ['TMUS', 'T-Mobile'], ['SPOT', 'Spotify'], ['NOK', 'Nokia'], ['ERIC-B.ST', 'Ericsson']] },
  { id: 'transport', label: 'Transport & logistics', tickers: [['MAERSK-B.CO', 'Mærsk'], ['DSV.CO', 'DSV'], ['UPS', 'UPS'], ['FDX', 'FedEx'], ['UNP', 'Union Pacific'], ['CSX', 'CSX'], ['DAL', 'Delta'], ['UAL', 'United Airlines']] },
  { id: 'crypto', label: 'Crypto-related', tickers: [['COIN', 'Coinbase'], ['MSTR', 'Strategy'], ['MARA', 'MARA Holdings'], ['RIOT', 'Riot Platforms'], ['HOOD', 'Robinhood'], ['CLSK', 'CleanSpark'], ['IBIT', 'iShares Bitcoin Trust']] },
  { id: 'denmark', label: 'Denmark', tickers: [['NOVO-B.CO', 'Novo Nordisk'], ['MAERSK-B.CO', 'Mærsk'], ['DSV.CO', 'DSV'], ['VWS.CO', 'Vestas'], ['DANSKE.CO', 'Danske Bank'], ['CARL-B.CO', 'Carlsberg'], ['ORSTED.CO', 'Ørsted'], ['PNDORA.CO', 'Pandora'], ['GMAB.CO', 'Genmab'], ['NSIS-B.CO', 'Novonesis'], ['COLO-B.CO', 'Coloplast'], ['ISS.CO', 'ISS'], ['TRYG.CO', 'Tryg'], ['DEMANT.CO', 'Demant']] },
]

export const ALL_SECTORS = [WATCHLIST_SECTOR, ...SECTORS]
