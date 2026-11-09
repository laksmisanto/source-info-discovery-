const validateSource = (req, res, next)=>{
  const {name, slug, site} = req.body;
  const error = [];

  if(!name || typeof name !== 'string' || !name.trim()){
    error.push("Name is required and must be a non-empty string");
  }
  if(!slug || typeof slug !== 'string' || !slug.trim()){
    error.push("Slug is required and must be a non-empty string");
  }
  if(!site || typeof site !== 'string' || !site.trim()){
    error.push("Site is required and must be a non-empty string");
  }
  if(error.length > 0){
    return res.status(400).json({
      success: false,
      message: "validation failed",
      error,
    });
  }

  next();

}

module.exports = validateSource;
