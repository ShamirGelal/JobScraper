// Keep explanations in a public vocabulary. Never copy arbitrary résumé text
// (including names, addresses and project details) into a score or dashboard.
const aliases=new Map();
function vocabulary(entries) {
  const labels=new Set();
  for(const entry of entries) {
    const names=entry.split('|');
    labels.add(names[0]);
    for(const name of names) aliases.set(name.toLowerCase().replaceAll('-',' '),names[0]);
  }
  return labels;
}

const skills=vocabulary([
  'Python|Python3|Python 3','C','C++|cpp','C#|c sharp','Java','JavaScript|js|ECMAScript',
  'TypeScript|ts','Go|Golang','Rust','R','Kotlin','Swift','Scala','Ruby','PHP','MATLAB','Objective-C',
  'Bash','PowerShell','Shell scripting','Assembly|assembly language','CUDA','SQL',
  'React|ReactJS|React.js','Node.js|NodeJS|Node JS','Vue|Vue.js|VueJS','Angular','Next.js|NextJS',
  'HTML|HTML5','CSS|CSS3','Three.js|ThreeJS','Flask','Django','FastAPI','Spring Boot','.NET|dotnet|ASP.NET',
  'API|APIs','REST API|REST APIs|RESTful API|RESTful APIs|RESTful services','OpenAPI|Open API','GraphQL','gRPC','Microservices|microservice',
  'Web services|web service','Dashboards|dashboard','Data analysis','Visualization|visualisation|visualizing',
  'SQLite','PostgreSQL|Postgres','MySQL','MongoDB','DynamoDB','Redis','NoSQL','Databases|database',
  'Kafka','Spark|Apache Spark','ETL','Data pipelines|data pipeline','Distributed systems',
  'Linux','Unix','Git','GitHub','GitHub Actions','CI/CD|CI CD|continuous integration',
  'Docker','Kubernetes|k8s','Terraform','Jenkins','AWS|Amazon Web Services','Azure|Microsoft Azure',
  'GCP|Google Cloud|Google Cloud Platform','AWS Lambda','S3','SSH','Paramiko','TCP/IP|TCP','UDP','Wireshark',
  'Unit testing|unit tests','Test automation|automated testing','Debugging|debug','Performance optimization',
  'PyTorch|torch','Torchvision','TensorFlow','Keras','NumPy','pandas','scikit-learn|sklearn','OpenCV','MediaPipe',
  'LangChain','Hugging Face|HuggingFace',
  'LLMs|LLM|large language models|large language model','RAG|retrieval augmented generation',
  'Neural networks|neural network','Transformers|transformer models','MLOps','Data visualization',
  'FPGA|FPGAs','ASIC|ASICs','VLSI','RTL','Verilog','SystemVerilog','VHDL','UVM','PCB|PCBs','KiCad','Altium Designer|Altium',
  'Microcontrollers|microcontroller|MCU|MCUs','Arduino','ESP32','STM32','RTOS','FreeRTOS',
  'I2C|I²C','SPI','UART','CAN bus','Device drivers|device driver','ROS|ROS 2|ROS2|robot operating system',
  'Sensors|sensor','Motors|motor','Control systems','Signal processing|DSP','RF|radio frequency',
  'Oscilloscopes|oscilloscope','CAD','SolidWorks','3D printing','Simulation|simulations',
  'SysML','MBSE|model based systems engineering','Requirements management','Fault tree analysis|fault trees',
  'Reliability engineering','Thermal analysis','Heat transfer','Fluid dynamics','CFD','ANSYS',
  'Wireless|WiFi|Wi Fi','Antennas|antenna','Schematics|schematic','Instrumentation','Control theory',
  'Signal integrity','Board bring up','Real time systems','CAN','Concurrency|concurrent programming',
  'Multithreading|multi threading','Image processing','Computer graphics','Android','iOS'
]);
const subjects=vocabulary([
  'Data structures','Algorithms|algorithm','Digital logic|digital design','Circuits|circuit design|circuit analysis',
  'Computer architecture','Operating systems','Linear algebra','Statistics','Probability','Calculus'
]);
const fields=vocabulary([
  'Computer science|CS','Computer engineering|CmpE','Electrical engineering|EE',
  'Mechanical engineering','Mathematics|math','Physics'
]);
const degrees=vocabulary([
  "Bachelor's|bachelor|bachelors|B.S|BS|BSc|B.A|undergraduate|undergraduates",
  "Master's|masters|M.S|MSc","PhD|Ph.D|doctoral|doctorate"
]);
const domains=vocabulary([
  'Software engineering|software|SWE|SDE|software development','Backend|back end',
  'Frontend|front end','Full stack|fullstack','Web development','Mobile development',
  'Systems engineering|systems engineer|system engineer|system engineering','Safety engineering',
  'DevOps','Cloud computing|cloud engineering','Site reliability|SRE','Cybersecurity',
  'Data engineering','Data science|data scientist','Machine learning|ML','Artificial intelligence|AI',
  'Deep learning','Reinforcement learning','Computer vision','Natural language processing|NLP',
  'Generative AI|GenAI','Hardware','Embedded systems|embedded|embedded system','Firmware',
  'Electronics','Robotics|robotic|robots|robot','Autonomous systems|autonomy|autonomous|self driving',
  'Quantitative development|quant|quantitative|algorithmic trading|trading systems'
]);

// Match the longest alias first. A word boundary alone cannot distinguish
// C, C++ and C#, or recognize a leading dot in .NET.
const escaped=[...aliases.keys()].sort((a,b)=>b.length-a.length)
  .map(name=>name.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&'));
const pattern=new RegExp('(?<![\\p{L}\\p{N}_])(?:'+escaped.join('|')+')(?![\\p{L}\\p{N}_+#])','giu');
export function extractTerms(text) {
  const normalized=String(text??'').normalize('NFKC').replace(/[’‘]/g,"'")
    .replace(/[-‐‑–—\s]+/g,' ')
    // Nontechnical uses of short language names are common on employer pages.
    .replace(/\b(?:r *(?:&|and) *d|ts *(?:\/ *)?(?:sci|clearance)|c (?:suite|level)|(?:grade(?: of)?|class|series|vitamin|schedule) c)\b(?![+#])/gi,' ')
    .replace(/\bgo (?:to|above|beyond|forward|for|on|the|out|further|ahead|through|back|directly|apply|get|live)\b/gi,' ')
    .replace(/\b(?:ECE|electrical *(?:&|and|\/) *computer engineering)\b/gi,'electrical engineering / computer engineering')
    .replace(/\bC\+\+(?:11|14|17|20|23|26)\b/gi,'C++');
  const found=new Set();
  for(const [word] of normalized.matchAll(pattern)) {
    if(word.toLowerCase()==='go' && word!=='Go') continue;
    if(word.toLowerCase()==='can' && word!=='CAN') continue;
    if(word.toLowerCase()==='r' && word!=='R') continue;
    found.add(aliases.get(word.toLowerCase()));
  }
  return [...found];
}

const union=(...lists)=>new Set(lists.flatMap(list=>[...list]));
// Specific methods can be both a learned skill and a career interest.
// Generic role labels such as "software" cannot prove a technical skill.
const technical=union(skills,subjects,['Machine learning','Deep learning','Reinforcement learning',
  'Computer vision','Natural language processing']);
const career=union(domains,fields);
const sectionKeys=['skills','experience','projects','education','interests'];
const prepared=Symbol('prepared résumé');

// Explicit preparation lets a scan reuse one index without caching applicant
// data globally or giving stale answers after an in-place profile edit.
export function prepareResume(resume) {
  const index={[prepared]:true};
  for(const key of sectionKeys) {
    const evidence=new Set((resume[key]??[]).flatMap(extractTerms));
    // Specific experience supports a broader term, never the reverse.
    for(const [specific,general] of [
      ['REST API','API'],['OpenAPI','API'],['AWS Lambda','AWS'],['GitHub Actions','GitHub'],
      ['SQLite','Databases'],['PostgreSQL','Databases'],['MySQL','Databases'],['DynamoDB','Databases'],
      ['MongoDB','Databases'],['Data visualization','Visualization'],['FreeRTOS','RTOS'],
      ['Android','Mobile development'],['iOS','Mobile development']
    ]) if(evidence.has(specific)) evidence.add(general);
    index[key]=evidence;
  }
  index.skills=union(index.skills,index.experience,index.projects,index.education);
  return index;
}

function compare(key,label,weight,targets,known,minimum=1,ceiling=100) {
  const matched=targets.filter(term=>known.has(term));
  const missing=targets.filter(term=>!known.has(term));
  const fraction=matched.length/Math.max(minimum,targets.length);
  // Job descriptions often list several alternative stacks. Give credit for
  // three distinct examples without treating every mention as mandatory.
  const depth=Math.min(1,matched.length/3);
  const coverage=targets.length>3 && minimum>1 ? (fraction+depth)/2 : fraction;
  const score=Math.min(ceiling,Math.round(100*coverage));
  return {key,label,weight,score,matched,missing};
}

export function scoreResume(job,resume) {
  const index=resume[prepared]?resume:prepareResume(resume);
  const title=extractTerms(job.title);
  const details=extractTerms(job.description);
  const terms=[...union(title,details)];
  const tools=terms.filter(t=>technical.has(t));
  const topics=terms.filter(t=>technical.has(t)||domains.has(t)&&title.includes(t));
  const academics=[...union(terms,(job.degrees??[]).flatMap(extractTerms))]
    .filter(t=>fields.has(t)||degrees.has(t)||subjects.has(t));
  const roles=title.filter(t=>career.has(t));
  // A single keyword is weak evidence. Fixed floors keep title-only listings
  // from getting full marks and missing sections never redistribute weight.
  const coverage=details.some(t=>technical.has(t))?'description':'limited';
  const ceiling=coverage==='limited'?50:100;
  const skill=compare('skills','Technical skills',35,tools,index.skills,2,ceiling);
  const components=[
    skill,
    compare('experience','Relevant experience',25,topics,index.experience,3,ceiling),
    compare('projects','Project relevance',20,topics,index.projects,3,ceiling),
    compare('education','Academic background',10,academics,index.education),
    compare('interests','Career interests',10,roles.length?roles:terms.filter(t=>career.has(t)),index.interests)
  ];
  const score=Math.round(components.reduce((sum,c)=>sum+c.score*c.weight,0)/100);
  return {score,coverage,components,matched:skill.matched,missing:skill.missing};
}
